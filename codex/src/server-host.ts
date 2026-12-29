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
import { awayWatch } from '../../node-host/away-watch'
import { fileViewerStore } from '../../node-host/viewer-files'
import { lockedCommandStore } from '../../node-host/session-state'
import type { SessionState } from './state'
import { withLostQueue, withRolloutArrivals } from './rollout-arrivals'
import { hasUserMessageSince, newestTurnEvent, turnIn, withCurrentRollout } from './transcript'
import { isAppSession } from './rollout-rows'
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

  async function queueMessage(s: SessionState, message: string, resolvedCli?: string): Promise<SendOutcome> {
    let cli: string
    try {
      cli = resolvedCli ?? s.cliPath ?? (await deps.fallbackCli())
    } catch (err) {
      return { state: 'rejected', reason: err instanceof Error ? err.message : String(err) }
    }
    try {
      const resume = (await deps.queueResumes?.(cli)) ? ['--resume'] : []
      const r = await deps.exec([cli, 'queue', ...resume, '--thread', s.sessionId, '--message', message], {
        cwd: s.root || '/',
        timeoutMs: 15_000,
      })
      if (r.code !== 0) return { state: 'unconfirmed', reason: r.stderr.trim() || `codex queue exited ${r.code}` }
      return { state: 'accepted', queuedId: /Queued message (\S+)/.exec(r.stdout)?.[1] ?? null }
    } catch (err) {
      return { state: 'unconfirmed', reason: err instanceof Error ? err.message : String(err) }
    }
  }

  /**
   * Puts the message into the running turn when the ChatGPT app runs the chat, and otherwise queues it. A steer that
   * failed queues only when the rollout does not show the message, since a window can time out on a steer that still
   * lands.
   */
  async function sendMessage(s: SessionState, message: string, resolvedCli?: string): Promise<SendOutcome> {
    const canSteer = deps.steer && s.presence.isTurnRunning && (await isAppSession(s.transcriptPath))
    if (canSteer) {
      const since = now()
      const r = await deps.steer!({ threadId: s.sessionId, text: message, cwd: s.root || '/' })
      const isInTurn = r.kind === 'steered' || (await hasUserMessageSince(s.transcriptPath, message, since))
      if (isInTurn) return { state: 'accepted', queuedId: null, isInTurn: true }
    }

    return queueMessage(s, message, resolvedCli)
  }

  const away =
    deps.openCatchUp &&
    awayWatch({ dir, now, storeOf: id => sessionStore(dir, id, now), start: deps.openCatchUp.startUpdate })
  const checkAway = (id: string) => {
    if (away) background.track(away.check(id))
  }
  if (away) deps.followClock?.(() => background.track(away.checkAll()))

  const hostFor = (
    id: string,
  ): Omit<SessionHost<SessionState>, 'ask'> & Pick<HerdrFileHost<SessionState>, 'viewers' | 'tellAway'> => {
    let preparedCli: string | undefined
    return {
      ...sessionStore(dir, id, now, deps.onWrite),
      viewers: fileViewerStore(dir, id, now, async () => deps.onWrite?.(await readState(dir, id))),
      commands: lockedCommandStore(dir, id, now, async () => deps.onWrite?.(await readState(dir, id))),
      prepare: async s => {
        preparedCli = s.cliPath ?? (await deps.fallbackCli())
      },
      deliver: (s, message) => sendMessage(s, message, preparedCli),
      perform: async (s, e) =>
        e.kind === 'scroll'
          ? NO_CONVERSATION_SCROLL
          : e.kind === 'copy'
            ? copyToClipboard(e.text, deps.exec)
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
   * It first finds a rollout Codex moved again, so the reads after it use the path it saves.
   */
  async function syncTurn(id: string): Promise<SessionState> {
    let isFailureChanged = false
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
        const { isRunning, isLost } = turnNow(s, newest)
        if (isRunning === s.presence.isTurnRunning) return withLostQueue(isFailureChanged ? s : arrived, now())

        return isRunning ? turnStarted(s, null) : cutOffTurn(s, now(), isLost)
      },
      now,
    )
    if (isFailureChanged) await deps.onWrite?.(synced)

    return synced
  }

  const wakeAfterSettle = async (id: string) => {
    await wakeSessionAfterSettle(hostFor(id), await syncTurn(id))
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
    const { dialogs } = await turnIn(s.transcriptPath, undefined)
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
    watchAway: (id: string) => away?.watch(id),
    served,
    onPress,
    onHerdrFile,
    onLocalPress,
  }
}
