import { randomUUID } from 'node:crypto'

import { ghFinder, ghIn } from '../../core/domain/gh'
import { isCompareInBackground } from '../../core/domain/press-messages'
import { isPrPress } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import { copyFileText } from '../../core/domain/file-text'
import { openTarget } from '../../core/domain/open-targets'
import type { RowPress } from '../../core/domain/presses'
import type { Precondition } from '../../core/domain/preconditions'
import { cutOffTurn, turnStarted } from '../../core/runtime/session-turns'
import type { SendOutcome } from '../../core/runtime/session-presses'
import { fetchPrs, prFetchTracker } from '../../core/runtime/host-prs'
import type { Background } from '../../node-host/background'
import { NO_PR_SHARED } from '../../core/domain/pr-fetch'
import { NO_SYNC_INPUTS } from '../../core/view/sync-state'
import type { PrShared } from '../../core/domain/pr-fetch'
import { closeNamedAsks, newNamedAsksLook } from '../../core/runtime/close-named-asks'
import { press, wakeAfterSettle as wakeSessionAfterSettle } from '../../core/runtime/host-press'
import type { PressOutcome } from '../../core/runtime/host-press'
import type { HeldWaits } from '../../core/runtime/held-waits'
import { NO_CONVERSATION_SCROLL } from '../../core/runtime/session-host'
import type { SessionHost } from '../../core/runtime/session-host'
import { NO_HOLDS } from '../../core/view/timing'
import { startedFile, startHerdrFile } from '../../core/remote/herdr-app'
import { startLocalPress } from '../../core/remote/local-press'
import type { LocalApply } from '../../node-host/local-presses'
import type { HerdrFileHost, StartedFile } from '../../core/remote/herdr-app'
import { isPressFile } from '../../core/remote/herdr-press-file'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import type { Holds } from '../../core/view/timing'
import { copyToClipboard } from '../../node-host/clipboard'
import { hasMissedPrompt, isTurnHeard, viewOf } from './core'
import type { TabView } from './core'
import { answerMessage } from './dialog-reply'
import { isEarlierTurnEnd, turnNow } from './lost-turn'
import { noteTurnDialogs } from './dialogs'
import type { HooksTrust } from '../../core/view/hooks-trust'
import { sessionStore } from './state'
import type { PressReply, ServerDeps } from './server'
import { pageName } from './server-tools'
import { POLL_MS, SETTLE_WINDOW_MS } from './settle'
import { readState, updateState } from './state'
import { awayWatch } from '../../node-host/away-watch'
import { fileViewerStore } from '../../node-host/viewer-files'
import { lockedCommandStore } from '../../node-host/session-state'
import type { SessionState } from './state'
import { withLostQueue, withRolloutArrivals } from './rollout-arrivals'
import { newestTurnEvent, rolloutEnd, turnIn, withCurrentRollout } from './transcript'
import { settleHandovers } from './handover'
import { refuseChangedPrsWhenIdle } from './changed-prs'
import { holdKept, isStopKept, keepIfWaiting, queueKept, waitsFor } from './kept'
import { queueMessage } from './message-queue'
import { reconcileUpdateStatus } from './update'
import { rememberRecent } from '../../core/runtime/recent'
import { delegatesSettled, onceEvery } from '../../core/domain/children'
import { delegatesInHerdr, herdrCheckGate } from '../../core/remote/herdr'
import { statusChanged } from '../../core/runtime/session-status'

const ROLLOUT_LOOKUP_MS = 60_000

export function makeSessionHost(
  deps: ServerDeps,
  newestTurns: Map<string, string>,
  hooksTrustNow: (s: SessionState, id: string) => HooksTrust | null,
  currentPage: () => Promise<string>,
  background: Background,
) {
  const { dir, now } = deps
  const gh = ghFinder(deps.exec)
  const glab = ghFinder(deps.exec, 'glab')
  const prFetches = prFetchTracker(now, id => {
    background.track(
      hostFor(id).update(s => {
        const prFetchPid = prFetches.isFetching(id) ? process.pid : undefined
        return s.prFetchPid === prFetchPid ? s : { ...s, prFetchPid }
      }),
    )
  })
  let isGhMissing = false
  let prShared: PrShared = NO_PR_SHARED

  async function sendMessage(s: SessionState, message: string, resolvedCli?: string): Promise<SendOutcome> {
    let cli: string
    try {
      cli = resolvedCli ?? s.cliPath ?? (await deps.fallbackCli())
    } catch (err) {
      return { state: 'rejected', reason: err instanceof Error ? err.message : String(err) }
    }

    return queueMessage(deps.exec, cli, s, message, (await deps.queueResumes?.(cli)) ?? false)
  }

  const away =
    deps.openCatchUp &&
    awayWatch({
      dir,
      now,
      storeOf: id => sessionStore(dir, id, now),
      start: deps.openCatchUp.startUpdate,
      alsoCheck: async id =>
        deps.runningSessions && closeNamedAsks<SessionState>(hostFor(id), id, deps.runningSessions),
    })
  const lookForNew = newNamedAsksLook()
  const checkAway = (id: string) => {
    if (away) background.track(away.check(id))
    if (away && deps.runningSessions) background.track(lookForNew<SessionState>(hostFor(id), id, deps.runningSessions))
  }
  if (away) deps.followClock?.(() => background.track(away.checkAll()))

  const hostFor = (
    id: string,
  ): Omit<SessionHost<SessionState>, 'ask'> &
    HeldWaits<SessionState> &
    Pick<HerdrFileHost<SessionState>, 'viewers' | 'tellAway'> => {
    let preparedCli: string | undefined
    const store = sessionStore(dir, id, now, deps.onWrite)
    const commands = lockedCommandStore(dir, id, now, async () => deps.onWrite?.(await readState(dir, id)))
    return {
      ...store,
      viewers: fileViewerStore(dir, id, now, async () => deps.onWrite?.(await readState(dir, id))),
      commands,
      prepare: async s => {
        preparedCli = s.cliPath ?? (await deps.fallbackCli())
      },
      waitsFor,
      isStopped: s => s.stopped === true,
      deliver: async (s, message, deliveryId) => {
        const kept = await keepIfWaiting({ ...store, commands }, message, deliveryId)
        if (!kept) return sendMessage(s, message, preparedCli)
        watchTurn(id)

        return kept
      },
      perform: async (s, e) =>
        e.kind === 'scroll'
          ? NO_CONVERSATION_SCROLL
          : e.kind === 'copy'
            ? copyToClipboard(e.text, deps.exec)
            : e.kind === 'copy-file'
              ? copyFileText(deps.exec, e.path, s.root, text => copyToClipboard(text, deps.exec))
              : open(s, e.target),
      refreshPrsIfDue: async () => fetchPrsWhenDue(id, await readState(dir, id), true),
      checkDelegatesIfDue: async () => checkDelegatesWhenDue(id, await readState(dir, id), true),
      tellAway: () => checkAway(id),
      refreshPrs: () => prFetches.fetchNow(id, () => fetchPrs(hostFor(id), true, true), true),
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
        run: (s, bin, onUnstartable) => ghIn(deps.exec, bin, s.root, onUnstartable),
        noteMissing: isMissing => {
          isGhMissing = isMissing
        },
      },
      glab: { find: glab.find, forget: glab.forget },
      settleWindowMs: SETTLE_WINDOW_MS,
      newId: randomUUID,
      answerMessage,
      comparePage: deps.comparePage,
      compareInBackground: isCompareInBackground('codex'),
    }
  }

  /** When each chat last looked for a rollout Codex moved. A miss walks every day folder, and the tab polls often. */
  const isLookupDue = onceEvery(ROLLOUT_LOOKUP_MS)
  const currentRollout = async (s: SessionState): Promise<SessionState> => {
    if (!isLookupDue(s.sessionId, now())) return s

    return withCurrentRollout(s)
  }

  /**
   * Sets whether a turn runs from the rollout's last turn row, read inside the state lock so no hook writes between.
   * It first finds a rollout Codex moved again, so the reads after it use the path it saves. A timed look ends a turn
   * and starts none, since Codex logs a turn's end after the Stop hook saved it. It does start one while a
   * message waits in Inbox, so the message is not sent into a turn no hook reported.
   */
  async function syncTurn(id: string, isTimedLook = false): Promise<SessionState> {
    let isFailureChanged = false
    let isTurnEnded = false
    const synced = await updateState(
      dir,
      id,
      async saved => {
        const arrived = await withRolloutArrivals(await currentRollout(saved), now())
        const newest = arrived.transcriptPath === null ? null : await newestTurnEvent(arrived.transcriptPath)
        const isTurnUnread = newest === 'unread' && arrived.presence.isTurnRunning
        isFailureChanged = isTurnUnread !== (arrived.turnReadFailedAt !== undefined)
        const { turnReadFailedAt: _failedAt, ...read } = arrived
        const s: SessionState = isTurnUnread ? { ...read, turnReadFailedAt: arrived.turnReadFailedAt ?? now() } : read
        if (newest === 'unread' || newest === null || isEarlierTurnEnd(s, newest, now()))
          return isFailureChanged ? s : arrived
        rememberRecent(newestTurns, id, newest.id)
        const { isRunning, isLost } = turnNow(s, newest)
        const isStopped = newest.kind === 'aborted' || isStopKept(s)
        const isUnheard = isStopped && newest.kind === 'completed' && !isTurnHeard(s, newest.id)
        const withStop = (x: SessionState): SessionState => {
          const isMissNew = isUnheard && !hasMissedPrompt(x.heard)
          const noted = isMissNew ? { ...x, heard: { ...x.heard, promptMissedAt: now() } } : x

          return isStopped === (x.stopped ?? false) ? noted : { ...noted, stopped: isStopped || undefined }
        }
        const mayStart = !isTimedLook || (s.kept?.length ?? 0) > 0
        if (isRunning === s.presence.isTurnRunning || (isRunning && !mayStart))
          return withStop(withLostQueue(isFailureChanged ? s : arrived, now()))

        isTurnEnded = !isRunning
        return withStop(isRunning ? turnStarted(s, null) : cutOffTurn(s, now(), isLost))
      },
      now,
    )
    if (isFailureChanged || isTurnEnded) await hostFor(id).update(s => s)
    if (synced.handovers?.length) settleInBackground(id)
    if (!synced.stopped || !synced.kept?.length) return synced
    const host = hostFor(id)
    await holdKept({ ...host, now })

    return host.read()
  }

  const settling = new Set<string>()

  /** Settles the messages a hook handed to a turn, outside the view that found them, since it reads the chat's log. */
  function settleInBackground(id: string) {
    if (settling.has(id)) return
    settling.add(id)
    const host = hostFor(id)
    background.track(
      settleHandovers({
        now,
        read: host.read,
        update: host.update,
        commands: host.commands,
        logEnd: s => rolloutEnd(s.transcriptPath),
      }).finally(() => settling.delete(id)),
    )
  }

  const wakeAfterSettle = async (id: string, isTimedLook = false) => {
    const session = await syncTurn(id, isTimedLook)
    const host = hostFor(id)
    await wakeSessionAfterSettle(host, session)
    await refuseChangedPrsWhenIdle({ ...host, now })
    await queueKept({ ...host, now, queue: sendMessage })
  }

  const watched = new Set<string>()

  /**
   * Looks at the chat every `POLL_MS` while a turn runs or a message waits in Inbox. Codex runs no hook when the person
   * stops a turn, and a chat in a terminal has no tab that asks for views.
   */
  function watchTurn(id: string) {
    if (watched.has(id)) return
    watched.add(id)
    const look = async () => {
      await wakeAfterSettle(id, true).catch(() => undefined)
      watched.delete(id)
      await watchTurnWhenDue(id)
    }
    setTimeout(() => void look(), POLL_MS).unref()
  }

  /** One timed look at a chat this server does not watch already. */
  const lookAtTurn = async (id: string) => void (watched.has(id) || (await syncTurn(id, true)))

  async function watchTurnWhenDue(id: string) {
    if (watched.has(id)) return
    const isDue = await readState(dir, id).then(
      s => s.presence.isTurnRunning || (s.kept?.length ?? 0) > 0,
      () => false,
    )
    if (isDue) watchTurn(id)
  }

  function fetchPrsNow(id: string) {
    background.track(prFetches.fetchNow(id, () => fetchPrs(hostFor(id), true)))
  }

  const isHerdrCheckDue = herdrCheckGate()

  /**
   * Asks Herdr about the running delegates at most each `HERDR_CHECK_MS` while a look shows the Status, so a
   * delegate's row follows Herdr while the session waits. The look's next view shows the change.
   */
  function checkDelegatesWhenDue(id: string, s: SessionState, shown = s.shownTab === 'overview') {
    if (!shown || !isHerdrCheckDue(id, now())) return
    background.track(
      delegatesInHerdr(s.ledger.overview, deps.exec).then(states => {
        if (states) return updateState(dir, id, x => statusChanged(x, o => delegatesSettled(o, states, now())), now)
        return undefined
      }),
    )
  }

  function fetchPrsWhenDue(id: string, s: SessionState, shown = s.shownTab === 'prs') {
    const seen = { ...s, prViews: { ...s.prViews, isGhMissing } }
    const run = prFetches.fetchWhenDue(id, seen, shown, () => fetchPrs(hostFor(id), true))
    if (run) background.track(run)
  }

  const served = async (s: SessionState, id: string, isDemo = false, holds: Holds = NO_HOLDS): Promise<TabView> => {
    const loadError = deps.loadError?.()
    const current = !isDemo && s.presence.isUpdating ? await reconcileUpdateStatus(dir, id) : s
    const session = { ...current, prViews: { ...current.prViews, isGhMissing: !isDemo && isGhMissing } }
    const inputs = {
      ...NO_SYNC_INPUTS,
      isFetchingPrs: !isDemo && prFetches.isFetching(id),
      turnReadFailedAt: isDemo ? null : (current.turnReadFailedAt ?? null),
      isDemo,
    }
    const view = viewOf(session, now(), holds, inputs)
    const trust = isDemo ? null : hooksTrustNow(current, id)
    const herdrAsk = isDemo ? null : await deps.herdrAsk?.view().catch(() => null)

    return {
      ...view,
      source: { session, holds, inputs },
      ...(trust ? { hooksTrust: trust } : {}),
      ...(herdrAsk ? { herdrAsk } : {}),
      thread: id,
      isFetchingPrs: !isDemo && prFetches.isFetching(id),
      isGhMissing: !isDemo && isGhMissing,
      devPage: pageName(await currentPage()),
      ...(deps.build ? { serverBuild: deps.build } : {}),
      ...(loadError ? { serverLoadError: loadError } : {}),
      ...(deps.isPluginFolderGone?.() ? { isPluginFolderGone: true } : {}),
      ...(deps.isNextBuild ? { isNextBuild: true } : {}),
    }
  }

  /**
   * Links the dialogs of the rollout's newest turn first, so an answer pressed while that turn runs answers its dialog.
   * Stop notes a turn's dialogs, so only an unlinked question from the turn still running needs the rollout read.
   */
  async function linkRunningDialogs(id: string, itemId: string) {
    const s = await readState(dir, id)
    const item = s.ledger.items.find(i => i.id === itemId)
    const canLink = item?.kind === 'question' && !item.dialog && item.turn === s.ledger.turn && s.presence.isTurnRunning
    if (!canLink) return
    const turn = await turnIn(s.transcriptPath, undefined)
    const dialogs = turn.dialogs.filter(d => d.isOpened || !item.isFromDialog)
    if (dialogs.length > 0) await updateState(dir, id, x => noteTurnDialogs(x, dialogs), now)
  }

  /** Reads the turn, and for an answer or a typed reply the running turn's dialogs, before a press applies. */
  async function beforePress(id: string, p: RowPress | PrPress) {
    await syncTurn(id).catch(() => undefined)
    if (!isPrPress(p) && (p.action === 'answer' || p.action === 'type'))
      await linkRunningDialogs(id, p.id).catch(() => undefined)
  }

  const wakeAfterPress = (id: string, outcome: PressOutcome) => {
    if (outcome.wakesAfterSettle)
      setTimeout(() => void wakeAfterSettle(id).catch(() => undefined), SETTLE_WINDOW_MS).unref()
  }

  /**
   * Applies a press from the tab, which sends what `when` the host checks before it applies the press, and `pressedAt`
   * for a press it draws applied from the press.
   */
  async function onPress(
    id: string,
    p: RowPress | PrPress,
    thread: unknown,
    holds: Holds,
    when: readonly Precondition[] = [],
    pressedAt?: number,
  ): Promise<PressReply> {
    await beforePress(id, p)
    const outcome = await press(hostFor(id), p, thread !== id, holds, undefined, when, pressedAt)
    wakeAfterPress(id, outcome)
    const { isUnconfirmed, wakesAfterSettle: _wakes, ...rest } = outcome

    return {
      view: await served(await readState(dir, id), id, false, holds),
      ...rest,
      ...(isUnconfirmed ? { delivery: 'unconfirmed' as const } : {}),
    }
  }

  /**
   * Applies a file the Herdr look or the companion wrote: a press, whose opens and copies the look may have run, a
   * look at the Status, or a collapse. Gives what waits for the agent's turn to end.
   */
  async function onHerdrFile(id: string, file: HerdrFile): Promise<StartedFile> {
    const pressed =
      file.format === 2 ? (file.kind === 'command' ? file.press : null) : isPressFile(file) ? file.press : null
    if (pressed) await beforePress(id, pressed)
    void readState(dir, id)
      .then(s => hooksTrustNow(s, id))
      .catch(() => undefined)

    return startedFile(await startHerdrFile(hostFor(id), file, id), outcome => wakeAfterPress(id, outcome))
  }

  /** Applies a press a scoped inbox wrote, as `startLocalPress` says. Gives what waits for the agent's turn to end. */
  const onLocalPress: LocalApply = async (id, file, record) => {
    if (isPressFile(file)) await beforePress(id, file.press)

    return startedFile(await startLocalPress(hostFor(id), file, record), outcome => wakeAfterPress(id, outcome))
  }

  const open = (s: SessionState, target: string) => openTarget(deps.exec, target, s.root, s.home)

  return {
    wakeAfterSettle,
    fetchPrsNow,
    fetchPrsWhenDue,
    checkDelegatesWhenDue,
    checkAway,
    watchTurnWhenDue,
    lookAtTurn,
    watchAway: (id: string) => away?.watch(id),
    served,
    onPress,
    onHerdrFile,
    onLocalPress,
  }
}
