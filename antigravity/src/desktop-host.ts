import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { changedPrRefusal } from '../../core/runtime/changed-prs'
import { startPress } from '../../core/runtime/host-press'
import type { PressOutcome } from '../../core/runtime/host-press'
import { isTabOpen, lookOnView } from '../../core/runtime/mcp-tab'
import { reopenedOnRefusal } from '../../core/runtime/remote-command-state'
import { reconcileUpdateStatus } from '../../core/runtime/session-host'
import type { SessionHost, UpdateHost } from '../../core/runtime/session-host'
import { withAttemptsUncertain, withHolds } from '../../core/runtime/session-presses'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { withProcessGone } from '../../core/runtime/session-turns'
import { withCollapse } from '../../core/view/collapse'
import { replyTooLongError } from '../../core/view/mcp-tab'
import type { McpPressReply, McpTabView } from '../../core/view/mcp-tab'
import { withPointsSettled } from '../../core/view/pressed-points'
import { isPrPress } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import type { ShownTab } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { Holds } from '../../core/view/timing'
import { undecidedTurn } from '../../core/domain/presence'
import type { ActiveTurn, TypedChanges } from '../../types'
import type { Background } from '../../node-host/background'
import { pageName } from '../../node-host/mcp-tab'
import { resultPicture } from '../../node-host/result-picture'
import { desktopDelivery } from './desktop-delivery'
import { hasNoLoggedStop, undecidedTurnLost, unreportedTurnEnded } from './desktop-turn'
import { blankDesktopView, buildDesktopView, makeDesktopDemo } from './desktop-view'
import type { ServerAbout } from './desktop-view'
import { appForkParent, withParent } from './fork'
import { applyTurnEvent } from './session'
import { agyStore } from './state'
import type { AgyState } from './state'
import { settleTranscriptArrivals } from './transcript-arrivals'

const PANE_CLOSED_BEFORE_SEND = 'The Inbox pane closed before this was sent.'

/** Refuses the held messages of presses made before `startedAt`, whose server ended with the app. */
function refuseEarlierHeld(s: AgyState, startedAt: number, reason: string): AgyState {
  let { ledger, told } = s
  const refused: string[] = []
  const lastActions: AgyState['lastActions'] = { ...s.lastActions }
  for (const [rowId, last] of Object.entries(s.lastActions)) {
    if (last.delivery?.state !== 'held' || last.at >= startedAt) continue
    refused.push(rowId)
    lastActions[rowId] = { ...last, delivery: { state: 'failed', reason } }
    ;({ ledger, told } = reopenedOnRefusal({ ledger, told }, rowId, last.at))
  }
  return refused.length > 0 ? withPointsSettled({ ...s, lastActions, ledger, told }, refused) : s
}

/** `s` without what a turn that ended before `startedAt` left running, since the app that ran it ended too. */
function withoutEarlierWork(s: AgyState, startedAt: number): AgyState {
  const { lastReplyAt } = s.presence
  const isTurnOfEarlierApp = lastReplyAt !== null && lastReplyAt < startedAt

  return isTurnOfEarlierApp ? withProcessGone(s) : s
}

export type DesktopHostOptions = {
  currentPage: () => Promise<string>
  process: string
  startedAt: number
  about: () => ServerAbout
}

export function createDesktopHandlers({
  dir,
  home,
  now,
  after,
  comparePage,
  desktop,
  ownerEnded,
  work,
  storeOf,
  hostFor,
  wake,
  wakeAfterPress,
  fetchPrsWhenDue,
  isFetchingPrs,
  isGhMissing,
  log,
}: {
  dir: string
  home: string
  now: () => number
  after: (ms: number, fn: () => void) => () => void
  comparePage: string
  desktop: DesktopHostOptions
  ownerEnded(owner: string): Promise<boolean>
  work: Background
  storeOf: (id: string, mode?: 'existing') => Pick<UpdateHost<AgyState>, 'read' | 'update' | 'exclusive'>
  hostFor: (id: string) => Omit<SessionHost<AgyState>, 'ask'>
  wake: (id: string) => Promise<void>
  wakeAfterPress: (id: string, outcome: PressOutcome) => void
  fetchPrsWhenDue: (id: string, s: AgyState, isTabShown: boolean) => void
  isFetchingPrs: (id: string) => boolean
  isGhMissing: () => boolean
  log: (text: string) => void
}) {
  let stopped = false
  const deliveries = new Map<string, ReturnType<typeof desktopDelivery<AgyState>>>()
  const inFlightSends = new Map<string, Promise<unknown>>()
  const waking = new Map<string, Promise<void>>()
  const recovered = new Map<string, Promise<void>>()
  const afterUpdateListeners = new Map<string, Set<(s: AgyState) => void>>()
  const stopListeners = new Set<() => void>()
  const RECORD_WAIT_MS = 500
  const demo = makeDesktopDemo({
    now,
    comparePage,
    currentPage: desktop.currentPage,
    about: desktop.about,
  })

  function onAfterUpdate(id: string, saved: AgyState) {
    const listeners = afterUpdateListeners.get(id)
    if (!listeners) return
    for (const listener of listeners) listener(saved)
  }

  function isAttempting(s: AgyState, deliveryId: string) {
    return s.sent.some(x => x.deliveryId === deliveryId && x.phase === 'attempting')
  }

  async function waitForRecorded(id: string, deliveryId: string): Promise<void> {
    let done = () => {}
    const waited = new Promise<void>(resolve => {
      let isSettled = false
      done = () => {
        if (isSettled) return
        isSettled = true
        resolve()
      }
    })
    const onUpdate = (saved: AgyState) => {
      if (!isAttempting(saved, deliveryId)) done()
    }
    let listeners = afterUpdateListeners.get(id)
    if (!listeners) {
      listeners = new Set()
      afterUpdateListeners.set(id, listeners)
    }
    listeners.add(onUpdate)
    stopListeners.add(done)
    const timer = setTimeout(done, RECORD_WAIT_MS)
    try {
      const current = await storeOf(id).read()
      if (!isAttempting(current, deliveryId)) done()
      await waited
    } finally {
      clearTimeout(timer)
      stopListeners.delete(done)
      listeners.delete(onUpdate)
      if (listeners.size === 0) afterUpdateListeners.delete(id)
    }
  }

  const sendKey = (id: string, deliveryId: string) => `${id}\0${deliveryId}`

  function deliveryOf(id: string) {
    if (stopped) throw new Error('The Inbox server stopped.')
    const known = deliveries.get(id)
    if (known) return known
    const made = desktopDelivery<AgyState>({
      now,
      after,
      isTabOpen: (s, at) => isTabOpen(s.tabSeenAt, at),
      refusalOf: message => changedPrRefusal(hostFor(id), message),
    })
    deliveries.set(id, made)

    return made
  }

  function wakeInBackground(id: string): Promise<void> {
    if (stopped) return Promise.resolve()
    const existing = waking.get(id)
    if (existing) return existing
    const started = recoverOnce(id, 'watch')
      .then(() => (stopped ? undefined : wake(id)))
      .catch(() => undefined)
      .finally(() => {
        if (waking.get(id) === started) waking.delete(id)
      })
    waking.set(id, started)
    work.track(started)
    return started
  }

  async function recoverOnce(id: string, source: 'watch' | 'open' = 'open'): Promise<void> {
    if (id === '') return Promise.resolve()
    const existing = recovered.get(id)
    if (existing) {
      await existing
      if (source === 'watch' || recovered.get(id) === existing) return
      return recoverOnce(id)
    }
    let found = false
    const run = appForkParent(dir, id)
      .then(parent =>
        storeOf(id, parent && source === 'open' ? undefined : 'existing').update(s => {
          found = true
          const live = deliveries.get(id)
          const unconfirmed = withAttemptsUncertain(
            withParent(s, parent),
            x =>
              x.deliveryId === null ||
              (!inFlightSends.has(sendKey(id, x.deliveryId)) && !live?.hasDelivery(x.deliveryId)),
          )
          const { startedAt } = desktop

          return withoutEarlierWork(refuseEarlierHeld(unconfirmed, startedAt, PANE_CLOSED_BEFORE_SEND), startedAt)
        }),
      )
      .then(() => {
        if (source === 'watch' && !found) recovered.delete(id)
      })
      .catch(error => {
        recovered.delete(id)
        throw error
      })
    recovered.set(id, run)
    return run
  }

  async function viewOf(
    id: string,
    holds: Holds = NO_HOLDS,
    known?: AgyState,
    offerMessages = true,
  ): Promise<McpTabView<AgyState>> {
    const devPage = pageName(await desktop.currentPage())
    if (id === '') return blankDesktopView(now(), devPage, desktop.about())
    const delivery = deliveryOf(id)
    const saved = known && !delivery.hasQueued() ? known : await agyStore.readState(dir, id)
    const current = saved.presence.isUpdating ? await reconcileUpdateStatus(storeOf(id, 'existing')) : saved
    const pendingMessages = offerMessages ? delivery.pendingFor(current, now()) : []

    return buildDesktopView(current, id, now(), holds, false, {
      about: desktop.about(),
      isFetchingPrs: isFetchingPrs(id),
      isGhMissing: isGhMissing(),
      devPage,
      pendingMessages,
    })
  }

  /** Ends the turn `seen` ran when it still is the session's turn, and saves `kept` as what is known of its end. */
  async function endIfCurrent(id: string, seen: AgyState, kept: ActiveTurn | null = null) {
    await storeOf(id, 'existing').update(s => {
      const sameTurn =
        s.presence.isTurnRunning === seen.presence.isTurnRunning &&
        s.turnProcess === seen.turnProcess &&
        s.presence.turnsStarted === seen.presence.turnsStarted &&
        s.presence.turnStartedAt === seen.presence.turnStartedAt
      if (!sameTurn) return s
      const cutOff = { kind: 'turn-cut-off', session: id } as const
      const ended = s.presence.isTurnRunning
        ? applyTurnEvent(s, cutOff, { now: now(), isOpen: false, reply: '' }).state
        : s
      const isUndecided = kept !== null && !kept.isLost

      return {
        ...ended,
        turnProcess: isUndecided ? s.turnProcess : undefined,
        presence: { ...ended.presence, activeTurn: kept },
      }
    })
  }

  /** Ends the turns of the app that closes this server. One the person did not stop stays undecided until the next app. */
  async function endOwnTurn(id: string) {
    const s = await storeOf(id).read()
    const hasTurn = s.presence.isTurnRunning || undecidedTurn(s.presence) !== null
    if (!hasTurn || s.turnProcess !== desktop.process) return
    const isUndecided = await hasNoLoggedStop(s, home, now())
    await endIfCurrent(id, s, isUndecided ? (s.presence.activeTurn ?? null) : null)
  }

  async function reconcileTurn(id: string): Promise<void> {
    if (id === '' || stopped) return
    await recoverOnce(id)
    const store = storeOf(id, 'existing')
    const saved = await store.read()
    if (stopped) return
    const ended = await unreportedTurnEnded(saved, { process: desktop.process, ownerEnded, home, now, log })
    if (stopped) return
    if (ended) await endIfCurrent(id, saved)
    const isLost = await undecidedTurnLost(saved, { process: desktop.process, ownerEnded, log })
    if (stopped) return
    const { activeTurn } = saved.presence
    if (isLost !== null) await endIfCurrent(id, saved, isLost && activeTurn ? { ...activeTurn, isLost } : null)
    if (!stopped && saved.sent.length > 0) {
      await settleTranscriptArrivals({ store, commands: hostFor(id).commands, now, log })
    }
  }

  async function onView(
    id: string,
    {
      demo: isDemo,
      sentTab,
      holds,
      shownRows,
    }: { demo: boolean; sentTab: ShownTab | null; holds: Holds; shownRows: Record<string, number> },
  ): Promise<McpTabView<AgyState>> {
    if (isDemo) return demo.serveDemo(id, demo.demoOf(id), holds)
    if (id === '') return viewOf('', holds)
    await reconcileTurn(id)
    const delivery = deliveryOf(id)
    const at = now()
    if (delivery.hasQueued()) {
      const before = await storeOf(id).read()
      const refused = delivery.expireIfClosed(before, at)
      for (const did of refused) {
        await inFlightSends.get(sendKey(id, did))?.catch(() => undefined)
        await waitForRecorded(id, did)
      }
    }
    const s = await storeOf(id).update(x => {
      const shownTab = sentTab ?? x.shownTab
      const looked = lookOnView(x, shownTab, at, shownRows, holds.listInput)
      return { ...withHolds(looked, holds), tabSeenAt: at, shownTab }
    })
    delivery.noteSeen(at)
    let didWake = false
    if (!delivery.hasQueued()) {
      didWake = true
      let resolveEnqueued = () => {}
      const enqueued = new Promise<void>(resolve => (resolveEnqueued = resolve))
      const unsub = delivery.onEnqueue(() => resolveEnqueued())
      const wakeRun = wakeInBackground(id)
      await Promise.race([enqueued, wakeRun]).finally(unsub)
    }
    fetchPrsWhenDue(id, s, s.shownTab === 'prs')
    return viewOf(id, holds, didWake ? undefined : s)
  }

  /** Saves the words the person typed in `id`'s pane and has not sent. */
  const onTyped = (id: string, rows: TypedChanges) => agyStore.saveTyped(dir, id, rows, now)

  /** The picture under the met goal of `id`, which the pane draws. */
  const onPicture = async (id: string) =>
    resultPicture(id === '' ? null : (await agyStore.readState(dir, id)).ledger.overview)

  async function onPress(
    id: string,
    p: RowPress | PrPress | { action: 'collapse'; id: string; isCollapsed: boolean },
    {
      demo: isDemo,
      thread,
      holds,
      when,
      pressedAt,
    }: { demo: boolean; thread: unknown; holds: Holds; when: readonly Precondition[]; pressedAt?: number },
  ): Promise<McpPressReply<AgyState>> {
    if (!isDemo && id && thread !== id) {
      const view = await viewOf(id, holds, undefined, false)
      return { view, copy: null, error: null, note: 'stale', pendingMessages: [] }
    }
    if ('action' in p && p.action === 'collapse') {
      if (isDemo) {
        const view = await demo.collapseDemo(id, p.id, p.isCollapsed, holds)
        return { view, copy: null, error: null, note: null, pendingMessages: [] }
      }
      if (id === '') {
        const view = await viewOf('', holds)
        return {
          view,
          copy: null,
          error: 'Send a message first to start this conversation.',
          note: null,
          pendingMessages: [],
        }
      }
      const view = await viewOf(id, holds, await storeOf(id).update(s => withCollapse(s, p.id, p.isCollapsed, now())))
      return { view, copy: null, error: null, note: null, pendingMessages: view.pendingMessages }
    }
    const pressInput = p as RowPress | PrPress
    if (isDemo) return demo.onDemoPress(id, pressInput, thread, holds, pressedAt)
    if (id === '') {
      const view = await viewOf('', holds)
      return {
        view,
        copy: null,
        error: 'Send a message first to start this conversation.',
        note: null,
        pendingMessages: [],
      }
    }
    const tooLong = replyTooLongError(pressInput)
    if (tooLong !== null) {
      const view = await viewOf(id, holds)
      return { view, copy: null, error: tooLong, note: null, pendingMessages: view.pendingMessages }
    }
    await recoverOnce(id)
    const started = await startPress(hostFor(id), pressInput, false, holds, undefined, when, pressedAt)
    const hasSend = started.effects?.some(e => e.kind === 'send') === true
    const deliveryId = started.deliveryId
    if (!hasSend || deliveryId === undefined || (!isPrPress(pressInput) && pressInput.action === 'undo')) {
      const outcome = await started.finish()
      wakeAfterPress(id, outcome)
      const view = await viewOf(id, holds)
      const { isUnconfirmed, wakesAfterSettle: _wakes, ...rest } = outcome
      return {
        view,
        ...rest,
        ...(isUnconfirmed ? { delivery: 'unconfirmed' as const } : {}),
        pendingMessages: view.pendingMessages,
      }
    }
    const delivery = deliveryOf(id)
    let winner: 'enqueued' | 'finished' | null = null
    let finishedOutcome: PressOutcome | null = null
    let resolveEnqueued = () => {}
    const enqueued = new Promise<void>(resolve => (resolveEnqueued = resolve))
    const unsub = delivery.onEnqueue(did => {
      if (did === deliveryId) {
        winner ??= 'enqueued'
        resolveEnqueued()
      }
    })
    const key = sendKey(id, deliveryId)
    const finished = started.finish().then(outcome => {
      finishedOutcome = outcome
      winner ??= 'finished'
      return outcome
    })
    inFlightSends.set(key, finished)
    work.track(
      finished
        .then(outcome => wakeAfterPress(id, outcome))
        .catch(() => undefined)
        .finally(() => {
          if (inFlightSends.get(key) === finished) inFlightSends.delete(key)
        }),
    )
    await Promise.race([enqueued, finished]).finally(unsub)
    const view = await viewOf(id, holds)
    const outcome = finishedOutcome as PressOutcome | null
    if (winner === 'finished' && outcome !== null) {
      const { isUnconfirmed, wakesAfterSettle: _wakes, ...rest } = outcome
      return {
        view,
        ...rest,
        ...(isUnconfirmed ? { delivery: 'unconfirmed' as const } : {}),
        pendingMessages: view.pendingMessages,
      }
    }

    return { view, copy: null, error: null, note: null, pendingMessages: view.pendingMessages }
  }

  async function onDelivery(
    id: string,
    deliveryId: string,
    outcome: SendOutcome,
    holds: Holds,
    isDemo = false,
  ): Promise<McpPressReply<AgyState>> {
    if (isDemo) {
      const view = await demo.serveDemo(id, demo.demoOf(id), holds)
      return { view, copy: null, error: null, note: null, pendingMessages: [] }
    }
    let settled = false
    if (id !== '') {
      const key = sendKey(id, deliveryId)
      settled = deliveryOf(id).report(deliveryId, outcome)
      if (settled || inFlightSends.has(key)) {
        await inFlightSends.get(key)?.catch(() => undefined)
        await waitForRecorded(id, deliveryId)
      }
    }
    const view = await viewOf(id, holds, undefined, settled)

    return {
      view,
      copy: null,
      error:
        !settled || outcome.state === 'accepted'
          ? null
          : outcome.state === 'rejected'
            ? `Not sent: ${outcome.reason}`
            : null,
      ...(settled && outcome.state === 'unconfirmed' ? { delivery: 'unconfirmed' as const } : {}),
      note: null,
      pendingMessages: view.pendingMessages,
    }
  }

  return {
    deliveryOf,
    wakeInBackground,
    reconcileTurn,
    endOwnTurn,
    onSaved: (id: string, s: AgyState) => deliveries.get(id)?.onSaved(s),
    onAfterUpdate,
    onView,
    onPress,
    onTyped,
    onPicture,
    onDelivery,
    isAwaitingArrival: () => [...deliveries.values()].some(delivery => delivery.isAwaitingArrival()),
    stop: () => {
      stopped = true
      for (const delivery of deliveries.values()) delivery.stop()
      for (const done of [...stopListeners]) done()
      deliveries.clear()
      recovered.clear()
      stopListeners.clear()
      afterUpdateListeners.clear()
    },
  }
}
