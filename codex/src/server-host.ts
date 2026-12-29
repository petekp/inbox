import { randomUUID } from 'node:crypto'

import { ghFinder, ghIn } from '../../core/domain/gh'
import { isCompareInBackground } from '../../core/domain/press-messages'
import { isPrPress } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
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
import { press, wakeAfterSettle as wakeSessionAfterSettle } from '../../core/runtime/host-press'
import type { PressOutcome } from '../../core/runtime/host-press'
import type { HeldWaits } from '../../core/runtime/held-waits'
import { NO_CONVERSATION_SCROLL } from '../../core/runtime/session-host'
import type { SessionHost } from '../../core/runtime/session-host'
import { NO_HOLDS } from '../../core/view/timing'
import { startedFile, startHerdrFile } from '../../core/remote/herdr-app'
import { startLocalPress } from '../../core/remote/local-press'
import type { LocalApply } from '../../node-host/local-presses'
import type { StartedFile } from '../../core/remote/herdr-app'
import { isPressFile } from '../../core/remote/herdr-press-file'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import type { Holds } from '../../core/view/timing'
import { copyToClipboard } from '../../node-host/clipboard'
import { viewOf } from './core'
import type { TabView } from './core'
import { answerMessage } from './dialog-reply'
import { turnNow } from './lost-turn'
import { noteTurnDialogs } from './dialogs'
import type { HooksTrust } from '../../core/view/hooks-trust'
import { sessionStore } from './state'
import type { PressReply, ServerDeps } from './server'
import { pageName } from './server-tools'
import { SETTLE_WINDOW_MS } from './settle'
import { readState, updateState } from './state'
import { fileViewerStore } from '../../node-host/viewer-files'
import { lockedCommandStore } from '../../node-host/session-state'
import type { ViewerStore } from '../../core/runtime/remote-viewers'
import type { SessionState } from './state'
import { withLostQueue, withRolloutArrivals } from './rollout-arrivals'
import type { TurnEvent } from './rollout-turns'
import { newestTurnEvent, rolloutTail, turnIn, withCurrentRollout } from './transcript'
import { settleHandovers } from './handover'
import { hasHooks, holdKept, keepIfWaiting, queueKept, waitsFor } from './kept'
import { queueMessage } from './message-queue'
import { reconcileUpdateStatus } from './update'
import { rememberRecent } from '../../core/runtime/recent'
import { delegatesSettled, onceEvery } from '../../core/domain/children'
import { delegatesInHerdr, herdrCheckGate } from '../../core/remote/herdr'
import { statusChanged } from '../../core/runtime/session-status'

const ROLLOUT_LOOKUP_MS = 60_000
/** How long a turn that started waits for its prompt hook before the server says that it runs. The hook takes about 0.1 s. */
const PROMPT_HOOK_WAIT_MS = 5_000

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

  const hostFor = (
    id: string,
  ): Omit<SessionHost<SessionState>, 'ask'> & HeldWaits<SessionState> & { viewers: ViewerStore } => {
    let preparedCli: string | undefined
    const store = sessionStore(dir, id, now, deps.onWrite)
    return {
      ...store,
      viewers: fileViewerStore(dir, id, now, async () => deps.onWrite?.(await readState(dir, id))),
      commands: lockedCommandStore(dir, id, now, async () => deps.onWrite?.(await readState(dir, id))),
      prepare: async s => {
        preparedCli = s.cliPath ?? (await deps.fallbackCli())
      },
      waitsFor,
      isStopped: s => s.stopped === true,
      deliver: async (s, message, deliveryId) =>
        (await keepIfWaiting(store, message, deliveryId)) ?? sendMessage(s, message, preparedCli),
      perform: async (s, e) =>
        e.kind === 'scroll'
          ? NO_CONVERSATION_SCROLL
          : e.kind === 'copy'
            ? copyToClipboard(e.text, deps.exec)
            : open(s, e.target),
      refreshPrsIfDue: async () => fetchPrsWhenDue(id, await readState(dir, id), true),
      checkDelegatesIfDue: async () => checkDelegatesWhenDue(id, await readState(dir, id), true),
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

  /** The turn each chat's log shows started, before the prompt hook that tells the inbox so, and when it was first seen. */
  const starts = new Map<string, { turnId: string; at: number }>()

  /**
   * Whether the hook of a turn that just started has yet to run. That hook has to see the chat as it was before the
   * turn, to tell which presses came before its prompt, so the server leaves the turn's start to it for a while.
   */
  function isLeftToHook(s: SessionState, newest: TurnEvent): boolean {
    const isUnheard = newest.kind === 'started' && hasHooks(s) && !s.heard.promptTurns.includes(newest.id)
    const seen = starts.get(s.sessionId)
    if (isUnheard && seen?.turnId !== newest.id) rememberRecent(starts, s.sessionId, { turnId: newest.id, at: now() })
    const seenAt = starts.get(s.sessionId)?.at ?? now()

    return isUnheard && now() - seenAt < PROMPT_HOOK_WAIT_MS
  }

  /**
   * Sets whether a turn runs from the rollout's last turn row, read inside the state lock so no hook writes between.
   * It first finds a rollout Codex moved again, so the reads after it use the path it saves.
   */
  async function syncTurn(id: string): Promise<SessionState> {
    return (await turnSynced(id)).session
  }

  /** The session as `syncTurn` says, and whether a turn is starting whose hook has yet to run. */
  async function turnSynced(id: string): Promise<{ session: SessionState; isStarting: boolean }> {
    let isFailureChanged = false
    let isStarting = false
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
        if (newest === 'unread' || newest === null) return isFailureChanged ? s : arrived
        rememberRecent(newestTurns, id, newest.id)
        isStarting = isLeftToHook(s, newest)
        if (isStarting) return isFailureChanged ? s : arrived
        const { isRunning, isLost } = turnNow(s, newest)
        const isStopped = newest.kind === 'aborted'
        const withStop = (x: SessionState): SessionState =>
          isStopped === (x.stopped ?? false) ? x : { ...x, stopped: isStopped || undefined }
        if (isRunning === s.presence.isTurnRunning)
          return withStop(withLostQueue(isFailureChanged ? s : arrived, now()))

        return withStop(isRunning ? turnStarted(s, null) : cutOffTurn(s, now(), isLost))
      },
      now,
    )
    if (isFailureChanged) await deps.onWrite?.(synced)
    if (synced.handovers?.length) settleInBackground(id)
    if (isStarting || !synced.stopped || !synced.kept?.length) return { session: synced, isStarting }
    const host = hostFor(id)
    await holdKept({ ...host, now })

    return { session: await host.read(), isStarting }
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
        lines: s => rolloutTail(s.transcriptPath),
      }).finally(() => settling.delete(id)),
    )
  }

  const wakeAfterSettle = async (id: string) => {
    const { session, isStarting } = await turnSynced(id)
    if (isStarting) return
    const host = hostFor(id)
    await wakeSessionAfterSettle(host, session)
    await queueKept({ ...host, now, queue: sendMessage })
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
    served,
    onPress,
    onHerdrFile,
    onLocalPress,
  }
}
