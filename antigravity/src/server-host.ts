import { hasProcessEnded } from './activation'
import { isPidRunning } from '../../node-host/pid'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'

import { delegatesSettled } from '../../core/domain/children'
import { ghFinder, ghIn } from '../../core/domain/gh'
import { copyFileText } from '../../core/domain/file-text'
import { openTarget } from '../../core/domain/open-targets'
import type { PrShared } from '../../core/domain/pr-fetch'
import { NO_PR_SHARED } from '../../core/domain/pr-fetch'
import { isCompareInBackground } from '../../core/domain/press-messages'
import { linkedPrReads } from '../../core/runtime/linked-pr-reads'
import type { Background } from '../../node-host/background'
import type { DelegateSession } from '../../core/remote/hc-terminals'
import type { AskBelow } from '../../core/domain/ask-match'
import type { RunningSession } from '../../core/domain/named-asks'
import { delegatesInHerdr, herdrCheckGate } from '../../core/remote/herdr'
import type { HerdrTarget } from '../../core/remote/herdr'
import { startedFile, startHerdrFile } from '../../core/remote/herdr-app'
import type { HerdrFileHost, StartedFile } from '../../core/remote/herdr-app'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { startLocalPress } from '../../core/remote/local-press'
import { changedPrRefusal } from '../../core/runtime/changed-prs'
import { closeNamedAsks, newNamedAsksLook } from '../../core/runtime/close-named-asks'
import { wakeAfterSettle } from '../../core/runtime/host-press'
import type { PressOutcome } from '../../core/runtime/host-press'
import { fetchPrs, prFetchTracker } from '../../core/runtime/host-prs'
import { isPrsTabViewed } from '../../core/runtime/remote-viewers'
import { NO_CONVERSATION_SCROLL, orderedKeys } from '../../core/runtime/session-host'
import type { SessionHost } from '../../core/runtime/session-host'
import { statusChanged } from '../../core/runtime/session-status'
import { copyToClipboard } from '../../node-host/clipboard'
import type { LocalApply } from '../../node-host/local-presses'
import type { RunWithInput } from '../../node-host/run'
import { lockedCommandStore, statePath } from '../../node-host/session-state'
import { awayWatch } from '../../node-host/away-watch'
import type { UpdateMode } from '../../node-host/detached-update'
import { fileViewerStore, readViewers } from '../../node-host/viewer-files'
import { agyDelivery, LEFT_REASON } from './deliver'
import { createDesktopHandlers } from './desktop-host'
import type { DesktopHostOptions } from './desktop-host'
import { DESKTOP_SETTLE_WINDOW_MS } from './desktop-view'
import type { OnWrite } from './host'
import { SETTLED_MS } from '../../core/view/timing'
import { agyStore } from './state'
import type { AgyState } from './state'
import { readAgyPrompt } from './terminal-status'
import { refusedUnread, saveRefusedCommands, unreadIds } from './unread'

/** What the server's sessions take from outside, so a test can supply its own. */
export type HostDeps = {
  /** The plugin's data folder, which holds the sessions. */
  dir: string
  agyPid: number
  now: () => number
  run: RunWithInput
  home: string
  /** The page template for a comparison, beside the server's bundle. */
  comparePage: string
  /** Reports each state the server writes to the Herdr look and the session summary. */
  onWrite?: OnWrite
  /** The Herdr terminal agy runs in, which the delegate check asks about. */
  herdrTarget?: HerdrTarget | null
  /** The delegate session a conversation runs as, as `core/remote/delegate-routing.ts:resolveDelegateSession` reads it. Without it, none. */
  delegate?: (sessionId: string) => Promise<DelegateSession | null>
  /** The open asks of the sessions under this one, as `core/remote/asks-below.ts:asksBelowReader` reads them for a `record` call. Without it, none. */
  asksBelow?: (input: Record<string, unknown>) => Promise<readonly AskBelow[]>
  /** The sessions that run here, as `core/remote/running-sessions.ts` reads them. Without it, no ask closes by them. */
  runningSessions?: () => Promise<readonly RunningSession[]>
  /** Starts the session's update process. Without it, the server never starts the call that tells the person what changed. */
  startUpdate?: (sessionId: string, mode?: UpdateMode) => void
  /** Runs `fn` once, `ms` from now. Returns how to cancel it. */
  after: (ms: number, fn: () => void) => () => void
  log: (text: string) => void
  /** The conversation ids the agy process holds open, or null when they cannot be read. */
  conversations?: () => Promise<readonly string[] | null>
  /** A null notification means the watch failed. A null return means it could not start. */
  watchLocks?: (created: (conversationId: string | null) => void) => (() => void) | null
}

/** `during` counts `run` as open until it settles, so a newer build takes over only after it. */
type SessionsDeps = HostDeps & { during: <T>(run: () => Promise<T>) => Promise<T> }

/** Where press messages go: Herdr terminal `hc send`, or the Antigravity desktop iframe's `ui/message`. */
type DeliveryTarget = { mode: 'herdr'; terminal: string; hc: () => string | null } | { mode: 'desktop' }

/** Runs `fn` for a key one call at a time. A call while one runs makes it run once more after, and shares that run. */
function coalesced(fn: (key: string) => Promise<void>) {
  const running = new Map<string, Promise<void>>()
  const isAgain = new Set<string>()

  return (key: string): Promise<void> => {
    const current = running.get(key)
    if (current) {
      isAgain.add(key)
      return current
    }
    const run = (async () => {
      do {
        isAgain.delete(key)
        await fn(key).catch(() => undefined)
      } while (isAgain.has(key))
    })().finally(() => running.delete(key))
    running.set(key, run)

    return run
  }
}

/**
 * The sessions this agy process serves: each one's `SessionHost`, and the server's reactions to the presses, saves and
 * terminal statuses it follows. Press messages go out one session at a time through `agyDelivery` or `desktopDelivery`.
 */
export function agySessions(
  deps: SessionsDeps,
  target: DeliveryTarget,
  work: Background,
  desktop?: DesktopHostOptions,
) {
  const { dir, now, run } = deps
  const isDesktop = target.mode === 'desktop'
  const settleWindowMs = isDesktop ? DESKTOP_SETTLE_WINDOW_MS : SETTLED_MS
  const gh = ghFinder(run)
  const glab = ghFinder(run, 'glab')
  const pendingWakes = new Set<() => void>()
  let stopped = false
  const deliveries = new Map<string, ReturnType<typeof agyDelivery<AgyState>>>()
  const sends = orderedKeys()
  const isHerdrCheckDue = herdrCheckGate()
  let isGhMissing = false
  let prShared: PrShared = NO_PR_SHARED
  const prFetches = prFetchTracker(now, id => {
    work.track(
      storeOf(id, 'existing').update(s => {
        const prFetchPid = prFetches.isFetching(id) ? process.pid : undefined
        return s.prFetchPid === prFetchPid ? s : { ...s, prFetchPid }
      }),
    )
  })
  const storeOf = (id: string, mode?: 'existing') => {
    const base = agyStore.sessionStore(dir, id, now, deps.onWrite, mode)
    if (!isDesktop) return base
    return {
      ...base,
      update: async (change: (s: AgyState) => AgyState) => {
        const saved = await base.update(change)
        desktopHost?.onAfterUpdate(id, saved)
        return saved
      },
    }
  }
  const lookHostOf = (id: string) => ({
    ...storeOf(id, 'existing'),
    update: (change: (s: AgyState) => AgyState) => changed(id, change),
  })
  const away =
    deps.startUpdate &&
    awayWatch({
      dir,
      now,
      storeOf: id => agyStore.sessionStore(dir, id, now, undefined, 'existing'),
      start: deps.startUpdate,
      alsoCheck: async id => deps.runningSessions && closeNamedAsks(lookHostOf(id), id, deps.runningSessions),
    })
  const lookForNew = newNamedAsksLook()
  const checkAway = (id: string) => {
    if (!away || stopped) return
    work.track(away.check(id))
    if (deps.runningSessions) work.track(lookForNew(lookHostOf(id), id, deps.runningSessions))
  }
  const reported = (id: string) => async () => deps.onWrite?.(await agyStore.readState(dir, id))
  const desktopHost = desktop
    ? createDesktopHandlers({
        dir,
        home: deps.home,
        now,
        after: deps.after,
        comparePage: deps.comparePage,
        desktop,
        ownerEnded: owner => hasProcessEnded(run, owner, isPidRunning),
        work,
        storeOf,
        hostFor,
        wake: id => wake(id),
        wakeAfterPress: (id, outcome) => wakeAfterPress(id, outcome),
        fetchPrsWhenDue,
        isFetchingPrs: id => prFetches.isFetching(id),
        isGhMissing: () => isGhMissing,
        log: deps.log,
      })
    : null

  function deliveryOf(id: string) {
    if (stopped) throw new Error(LEFT_REASON)
    const known = deliveries.get(id)
    if (known) return known
    if (target.mode !== 'herdr') throw new Error('Herdr delivery used in desktop mode.')
    const store = storeOf(id, 'existing')
    const made = agyDelivery<AgyState>({
      exec: (args, signal) => run(args, { cwd: '/', timeoutMs: 0, signal }),
      serialize: attempt => sends.run('send', attempt),
      refusalOf: message => changedPrRefusal(hostFor(id, 'existing'), message),
      readPrompt: program => readAgyPrompt(run, program, target.terminal, deps.agyPid),
      log: deps.log,
      hc: target.hc,
      terminal: target.terminal,
      read: store.read,
      update: async change => {
        let found = false
        const after = await store.update(s => {
          found = true
          return change(s)
        })
        if (!found) throw new Error(LEFT_REASON)
        return after
      },
      conversations: deps.conversations,
      watchLocks: deps.watchLocks,
      refuse: async (ids, reason) => {
        let before: AgyState | null = null
        await store.update(s => {
          before = s
          return refusedUnread(s, ids, reason)
        })
        if (before) await saveRefusedCommands(lockedCommandStore(dir, id, now, reported(id)), before, ids, reason)
      },
    })
    deliveries.set(id, made)

    return made
  }

  function hostFor(
    id: string,
    mode?: 'existing',
  ): Omit<SessionHost<AgyState>, 'ask'> & Pick<HerdrFileHost<AgyState>, 'viewers' | 'tellAway'> {
    const store = storeOf(id, mode)

    return {
      ...store,
      viewers: fileViewerStore(dir, id, now, reported(id)),
      commands: lockedCommandStore(dir, id, now, reported(id)),
      deliver: async (s, text, deliveryId) => {
        if (stopped) return { state: 'rejected', reason: LEFT_REASON }
        const delivery = isDesktop && desktopHost ? desktopHost.deliveryOf(id) : deliveryOf(id)

        return deps.during(() => delivery.deliver(s, text, deliveryId))
      },
      isDeliveryHeldUntilRun: true,
      supportsResume: true,
      perform: async (s, e) =>
        e.kind === 'scroll'
          ? NO_CONVERSATION_SCROLL
          : e.kind === 'copy'
            ? copyToClipboard(e.text, run)
            : e.kind === 'copy-file'
              ? copyFileText(run, e.path, s.root, text => copyToClipboard(text, run))
              : openTarget(run, e.target, s.root ?? '', deps.home),
      refreshPrsIfDue: async () => fetchPrsWhenDue(id, await store.read(), true),
      checkDelegatesIfDue: () => checkDelegatesWhenDue(id),
      tellAway: () => checkAway(id),
      refreshPrs: () => prFetches.fetchNow(id, () => fetchPrs(hostFor(id, 'existing'), true, true), true),
      fetchPrsInBackground: () => fetchPrsNow(id),
      gh: {
        shared: {
          read: async () => prShared,
          write: async change => {
            prShared = change(prShared)
          },
        },
        find: gh.find,
        forget: gh.forget,
        run: (s, bin, onUnstartable) => ghIn(run, bin, s.root ?? '', onUnstartable),
        noteMissing: isMissing => {
          isGhMissing = isMissing
        },
      },
      glab: { find: glab.find, forget: glab.forget },
      settleWindowMs,
      newId: randomUUID,
      comparePage: deps.comparePage,
      compareInBackground: isCompareInBackground('antigravity'),
    }
  }

  const linkedPrs = linkedPrReads(id => agyStore.readState(dir, id), fetchPrsNow)

  function fetchPrsNow(id: string): void {
    work.track(prFetches.fetchNow(id, () => fetchPrs(hostFor(id, 'existing'), true)))
  }

  function fetchPrsWhenDue(id: string, s: AgyState, isTabShown: boolean): void {
    const seen = { ...s, prViews: { ...s.prViews, isGhMissing } }
    const fetching = prFetches.fetchWhenDue(id, seen, isTabShown, () => fetchPrs(hostFor(id, 'existing'), true))
    if (fetching) work.track(fetching)
  }

  async function checkDelegatesWhenDue(id: string): Promise<void> {
    if (!isHerdrCheckDue(id, now())) return
    const s = await agyStore.readState(dir, id)
    const states = await delegatesInHerdr(s.ledger.overview, run, deps.herdrTarget ?? null)
    if (states) await storeOf(id, 'existing').update(x => statusChanged(x, o => delegatesSettled(o, states, now())))
  }

  const wake = (id: string) => wakeAfterSettle(hostFor(id, 'existing'))

  const wakeAfterPress = (id: string, outcome: PressOutcome) => {
    if (stopped || !outcome.wakesAfterSettle) return
    const cancel = deps.after(settleWindowMs, () => {
      pendingWakes.delete(cancel)
      if (stopped) return
      if (isDesktop && desktopHost) void desktopHost.wakeInBackground(id)
      else work.track(wake(id))
    })
    pendingWakes.add(cancel)
  }

  const onDesktopView: NonNullable<typeof desktopHost>['onView'] = (id, opts) => {
    if (!desktopHost) throw new Error('Desktop view used in Herdr mode.')
    const view = desktopHost.onView(id, opts)
    if (!opts.demo && id !== '') void view.then(() => checkAway(id)).catch(() => undefined)

    return view
  }
  const onDesktopPress: NonNullable<typeof desktopHost>['onPress'] = (id, p, opts) => {
    if (!desktopHost) throw new Error('Desktop press used in Herdr mode.')
    return desktopHost.onPress(id, p, opts)
  }
  const onDesktopDelivery: NonNullable<typeof desktopHost>['onDelivery'] = (id, deliveryId, outcome, holds, isDemo) => {
    if (!desktopHost) throw new Error('Desktop delivery used in Herdr mode.')
    return desktopHost.onDelivery(id, deliveryId, outcome, holds, isDemo)
  }

  const onDesktopTyped: NonNullable<typeof desktopHost>['onTyped'] = (id, rows) => {
    if (!desktopHost) throw new Error('Desktop typed words used in Herdr mode.')
    return desktopHost.onTyped(id, rows)
  }
  const onDesktopPicture: NonNullable<typeof desktopHost>['onPicture'] = id => {
    if (!desktopHost) throw new Error('Desktop picture used in Herdr mode.')
    return desktopHost.onPicture(id)
  }

  const reconcileDesktopTurn = (id: string): Promise<void> =>
    desktopHost ? desktopHost.reconcileTurn(id) : Promise.resolve()

  /** Applies a file the Herdr look wrote. Gives what waits for agy's turn to end. */
  const onHerdrFile = async (id: string, file: HerdrFile): Promise<StartedFile> =>
    startedFile(await startHerdrFile(hostFor(id), file, id), outcome => wakeAfterPress(id, outcome))

  /** Applies a press a scoped inbox wrote, as `startLocalPress` says. Gives what waits for agy's turn to end. */
  const onLocalPress: LocalApply = async (id, file, record) =>
    startedFile(await startLocalPress(hostFor(id), file, record), outcome => wakeAfterPress(id, outcome))

  /**
   * Lets the delivery of each other session that ended see its end, then forgets it. The hooks unpublish a session as
   * `/clear` ends it, so its last save reaches the server only through the session that replaced it: a save of that
   * session, or a change of the terminal's status.
   */
  async function endOthers(id: string): Promise<void> {
    for (const [other, delivery] of deliveries) {
      if (other === id) continue
      try {
        const s = await agyStore.readState(dir, other)
        if (s.endedAt === null) continue
        await delivery.onSaved(s)
        deliveries.delete(other)
      } catch (err) {
        deps.log(`agy delivery of ${other} not ended: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  /**
   * Takes a session's newest saved state, as after a hook saved it: settles the message waiting to arrive and sends
   * the next held one, wakes the Done rows once no turn runs, and reads the PRs when they are due. The prune's delete of a
   * session is heard too, and writes nothing.
   */
  const heard = coalesced(async id => {
    if (stopped) return
    const isDeleted = (await stat(statePath(dir, id)).catch(() => null)) === null
    if (isDeleted || stopped) return
    const s = await agyStore.readState(dir, id)
    if (stopped) return
    if (s.endedAt === null) checkAway(id)
    else away?.forget(id)
    if (isDesktop) {
      desktopHost?.onSaved(id, s)
      const isTurnIdle = !s.presence.isTurnRunning && s.endedAt === null
      if (isTurnIdle) void desktopHost?.wakeInBackground(id)
      fetchPrsWhenDue(id, s, s.shownTab === 'prs')
      work.track(linkedPrs.heard(id))
      return
    }
    await endOthers(id)
    if (stopped) return
    await deliveryOf(id).onSaved(s)
    const isTurnIdle = !s.presence.isTurnRunning && s.endedAt === null
    if (isTurnIdle) await wake(id)
    fetchPrsWhenDue(id, s, isPrsTabViewed((await readViewers(dir, id)).leases, now()))
    work.track(linkedPrs.heard(id))
  })

  /** Saves a change the server made to a session, and lets its held messages go when the change frees them. */
  async function changed(id: string, change: (s: AgyState) => AgyState): Promise<AgyState> {
    const saved = await storeOf(id, 'existing').update(change)
    if (stopped) return saved
    if (isDesktop) {
      desktopHost?.onSaved(id, saved)
      return saved
    }
    await endOthers(id)
    if (!stopped) await deliveryOf(id).onSaved(saved)

    return saved
  }

  /**
   * Ends a session as agy exits: applies `end` once and refuses its unread messages' commands. It saves without
   * publishing, since the server removes the session's Herdr file and summary next.
   */
  async function ended(id: string, end: (s: AgyState) => AgyState): Promise<void> {
    let before: AgyState | null = null
    await agyStore
      .sessionStore(dir, id, now, async () => undefined, 'existing')
      .update(s => {
        if (s.endedAt !== null) return s
        before = s
        return end(s)
      })
    if (before === null) return
    const commands = lockedCommandStore(dir, id, now)
    await saveRefusedCommands(commands, before, unreadIds(before), LEFT_REASON)
  }

  const stopDeliveries = () => {
    stopped = true
    for (const cancel of pendingWakes) cancel()
    pendingWakes.clear()
    for (const delivery of deliveries.values()) delivery.stop()
    deliveries.clear()
    desktopHost?.stop()
  }

  const isAwaitingArrival = () => desktopHost?.isAwaitingArrival() ?? false

  return {
    hostFor,
    storeOf,
    fetchPrsNow,
    prsAsked: linkedPrs.asked,
    checkAllAway: async () => away?.checkAll(),
    onHerdrFile,
    onLocalPress,
    onDesktopView,
    onDesktopPress,
    onDesktopDelivery,
    onDesktopTyped,
    onDesktopPicture,
    reconcileDesktopTurn,
    endDesktopTurn: (id: string) => desktopHost?.endOwnTurn(id) ?? Promise.resolve(),
    heard,
    changed,
    ended,
    isAwaitingArrival,
    stopDeliveries,
  }
}

export type AgySessions = ReturnType<typeof agySessions>
