import type { Hook } from 'claude-code'

import type { Session, Stop, TurnEnd } from '../../types'
import { delegatesSettled, subagentsSettled } from '../../core/domain/children'
import { leavesWork } from '../../core/domain/server-command'
import { stopOfMessage } from './claude'
import { withApiError } from '../../core/domain/stops'
import { withReplyWaitEnded } from './explanation-reply'
import { addsTabPr, isPrFetchDue } from '../../core/runtime/host-prs'
import { press } from '../../core/runtime/host-press'
import type { RowPress } from '../../core/domain/presses'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { closeDialogs } from './mod-dialogs'
import { isPaneShown, isPrsTabShown, readUi, redraw, shownScreenTab } from './mod-drawn'
import { delegatesAsked } from './mod-herdr'
import { placeNow } from './mod-load'
import { wakeLocalPresses } from './mod-local-presses'
import type { Mod } from './mod-ports'
import { wakeAfterSettle } from './mod-press-run'
import { askedCalls } from './mod-records'
import { currentOwner, isCurrent } from './mod-sessions'
import { withQueueNotConfirmed } from '../../core/runtime/message-moves'
import { mod, resetTurn, sessionState } from './mod-state'
import { noteAgentWork } from './mod-tool-calls'
import { updateLedger } from './mod-updates'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { tabPrs } from '../../core/domain/pr-fetch'
import { upgradeSession } from '../../core/view/session-files'
import { statusChanged } from '../../core/runtime/session-status'
import { endTurn, startTurn, turnEnded, turnStarted, withWorkLeft } from '../../core/runtime/session-turns'
import { turnReply } from '../../core/domain/text'
import { turnSeen } from '../../core/runtime/session-presence'
import { resumableStop } from '../../core/view/banners'
import { findRunner, ownRunner } from './mod-runner'

type TurnCompleteEvent = Parameters<Hook<'turn.complete'>>[1]

const TURN_ENDS: Record<TurnCompleteEvent['reason'], TurnEnd['how']> = {
  aborted: 'cancelled',
  error: 'failed',
  refusal: 'failed',
  answer: 'finished',
}

const RESUME_PRESS: RowPress = { action: 'resume', id: 'session' }

export async function setStop(m: Mod, stop: Stop | null) {
  const owner = currentOwner()
  if (stop === null && (await m.atoms.session.read()).stop === null) return
  await m.commit(owner, s => ({ ...s, stop }))
  void m.publishStatus()
}

/**
 * Gives the stop of the turn that ended at `at` its cause, from the error text the transcript ends on. The next turn can
 * start while the transcript is read, and its start clears the stop, so a stop that is gone or another turn's stays.
 */
async function setStopFromLastReply(m: Mod, at: number) {
  const owner = currentOwner()
  const last = (await m.conversation.messages().catch(() => [])).at(-1)
  if (!isCurrent(owner)) return
  const message = last?.role === 'assistant' ? last.text : ''
  await m.commit(owner, s => (s.stop?.at === at ? { ...s, stop: withApiError({ ...stopOfMessage(message), at }) } : s))
  void m.publishStatus()
}

/**
 * Runs Resume as the shared press, which saves it as the session's last press before it sends, so every look reads
 * "Resuming…" or why it was not sent from the session. [Resume] keeps its key while it reads "Resuming…", so a second
 * press lands here, and the shared press refuses it. A press that could not be saved keeps why in `sessionState`.
 */
export async function resume(m: Mod) {
  sessionState.resumeFailure = null
  const owner = currentOwner()
  const s = await m.atoms.session.read().catch(() => null)
  const at = await m.clock.now()
  const error = await (async () => {
    const ui = await readUi(m)
    if (!isCurrent(owner)) return null
    return (await press(m.hostOf(owner), RESUME_PRESS, false, holdsOf(ui, at))).error
  })().catch((err: unknown) => `Not sent: ${err instanceof Error ? err.message : String(err)}`)
  const stop = s && resumableStop(s)
  if (error === null || !stop || !isCurrent(owner)) return
  sessionState.resumeFailure = { stopAt: stop.at, at, turnsStarted: s.presence.turnsStarted, text: error }
  await redraw(m).catch(() => undefined)
}

/** A turn starts. A subagent's turn counts as its work, and the main agent's turn is counted before it can end. */
export async function noteTurnStart(m: Mod, agentId: string | undefined) {
  if (agentId) {
    if (mod.isOn) await noteAgentWork(m, agentId)
    return
  }
  resetTurn()
  // Counted here, before the
  // turn can end, since a reload can cut off its end-of-turn hook.
  if (!mod.isOn) return
  const owner = currentOwner()
  const before = await m.atoms.session.read()
  const startedAt = await m.clock.now()
  await m.commit(owner, s => turnSeen(turnStarted(startTurn(s), startedAt), ownRunner(), startedAt))
  if (before.stop) void m.publishStatus()
  void findRunner(m).catch(() => undefined)
}

function withTurnOver(s: Session, endedAt: number, { reason, answer }: TurnCompleteEvent): Session {
  const ended = turnEnded(s, endedAt, undefined, TURN_ENDS[reason])
  const { lastTurnEnd } = ended.presence
  const isStillRead = sessionState.isDialogDismissed && lastTurnEnd
  const noted = isStillRead
    ? { ...ended, presence: { ...ended.presence, lastTurnEnd: { ...lastTurnEnd, isStillRead: true as const } } }
    : ended
  // `turnCommands` holds this turn's commands alone, so an earlier turn's mark goes first.
  const turnOver = withWorkLeft(withWorkLeft(noted, false), leavesWork([...sessionState.turnCommands.values()]))
  // A stop can take back what Claude Code queued, so a queued message may never run. `submit` says so for each one this
  // process still waits on.
  const isStillAsked = (id: string) => s.sent.some(x => x.deliveryId === id && x.phase === 'attempting')
  const settled = reason === 'aborted' ? withQueueNotConfirmed(turnOver, isStillAsked) : turnOver

  const stop = reason === 'error' ? withApiError({ ...stopOfMessage(answer), at: endedAt }) : turnOver.stop

  return { ...settled, stop, lastActions: withReplyWaitEnded(settled.lastActions) }
}

/** The main agent's turn ended: its children settle, and an answered turn runs the inbox model's update. */
export async function noteTurnEnd(m: Mod, e: TurnCompleteEvent) {
  if (e.agentId) return
  const owner = currentOwner()
  askedCalls.clear()
  const isStopped = e.reason === 'aborted'
  if (isStopped && mod.isOn) sessionState.isSendHeld = true
  const endedAt = await m.clock.now()
  // Saved before anything is looked up: the person can quit during a look-up, and an open turn reads as cut off. The
  // stop of an error is saved with it, and `setStopFromLastReply` gives it its cause.
  if (mod.isOn) await m.commit(owner, s => withTurnOver(s, endedAt, e))
  await closeDialogs(m, null)
  if (!mod.isOn || !isCurrent(owner)) return
  if (e.reason === 'error') await setStopFromLastReply(m, endedAt)
  const [listed, inHerdr, place] = await Promise.all([
    m.conversation.agents().catch(() => null),
    m.atoms.session.read().then(s => delegatesAsked(m.herdr, upgradeSession(s).ledger.overview)),
    placeNow(m),
  ])
  const running = listed && new Set(listed.filter(a => a.status === 'running' || a.status === 'pending').map(a => a.id))
  await m.commit(owner, s => {
    const withSubagents = running ? statusChanged(s, o => subagentsSettled(o, running, endedAt)) : s
    const withDelegates = inHerdr
      ? statusChanged(withSubagents, o => delegatesSettled(o, inHerdr, endedAt))
      : withSubagents
    return place ? place(withDelegates) : withDelegates
  })
  if (!isCurrent(owner)) return
  void wakeAfterSettle(m).catch(() => undefined)
  wakeLocalPresses()
  const reply = turnReply([turnReply(sessionState.stepTexts, e.answer), sessionState.turnBox ?? ''])
  const isAnswered = e.reason === 'answer' && reply !== ''
  if (!isAnswered && !sessionState.isDialogDismissed) return

  const [screenTab, isShown, now, before] = await Promise.all([
    shownScreenTab(m),
    isPaneShown(m),
    m.clock.now(),
    m.atoms.session.read(),
  ])
  if (!isCurrent(owner)) return
  const queuesEmptyReply = sessionState.isDialogDismissed
  resetTurn()
  await m.atoms.away.update(a => ({ ...a, lastActiveAt: now }))
  await m.commit(owner, s => endTurn(CLAUDE_CODE, s, reply, isShown, now, { tab: screenTab, queuesEmptyReply }))
  if (!isCurrent(owner)) return
  updateLedger(m)
  const after = await m.atoms.session.read()
  const addsPr = addsTabPr(before, after)
  const tracksPrs = tabPrs(after.ledger).length > 0 || after.prViews.branchRef !== null
  const isTabShown = await isPrsTabShown(m)
  if (addsPr || (tracksPrs && isPrFetchDue(after, mod.prFetchEndedAt, now, isTabShown))) void m.fetchPrs(isTabShown)
}
