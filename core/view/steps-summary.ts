import type { Dialog, Session } from '../../types'
import { lostTurn, newestTurnEnd } from '../domain/presence'
import { resumableStop, resumeOf, stopText } from './banners'
import { momentText } from './moment-text'
import { goalUnsentText } from './suggested-goals'

export const CONTINUE_LABEL = 'Tell the agent to continue'
export const CONTINUED_LABEL = 'Told the agent to continue'

/**
 * The agent's work stopped before it finished: on an error its host reported, or with a turn whose process ended.
 * `canContinue` says the message "Continue" can get it going again.
 */
export type StepsStop = {
  at: number
  why: string | null
  canContinue: boolean
  isContinueSent: boolean
  isUnconfirmed: boolean
  failure: string | null
}

export function stoppedOf(s: Session): StepsStop | null {
  const lost = s.stop === null ? lostTurn(s.presence) : null
  const at = s.stop?.at ?? lost?.at
  if (at === undefined) return null
  const press = resumeOf({ at }, s.lastActions, s.presence.turnsStarted, s.sent)

  return {
    at,
    why: s.stop && stopText(s.stop),
    canContinue: resumableStop(s) !== null,
    isContinueSent: press.isSent,
    isUnconfirmed: press.isUnconfirmed,
    failure: press.failure,
  }
}

type SummaryInput = {
  s: Session
  now: number
  goal: { isMet: boolean; hasSteps: boolean } | null
  /** Whether an ask or a delegate waits on the person. Each one has its own row, so no sentence says it. */
  isPersonNeeded: boolean
  stop: StepsStop | null
  /** Whether the agent's turn ended and so did each helper, by what their hosts reported. A helper that only looks idle has not. */
  isAllWorkEnded: boolean
  /** Whether work that may serve the goal runs. Work the Status call placed outside the goal does not count. */
  isGoalWorkRunning: boolean
  /** The step that waits on someone else, named in a sentence, or null. */
  hold: string | null
  isTurnRunning: boolean
  /** Whether a step under way waits on nobody, so its mark alone says the agent is on it. */
  isAgentOnStep: boolean
  /** The step whose work runs while it waits on the person, by name, or null. */
  runningHeld: string | null
  /** The work that runs and serves no step, by name. Null with none, or with several behind a fold. */
  runningUnseen: string | null
  /** Whether an open ask holds up a step. */
  isStepHeld: boolean
  openDialog: Dialog['kind'] | null
}

const DIALOG_SENTENCE: Record<Dialog['kind'], string> = {
  permission: 'The agent waits for your permission.',
  question: 'The agent waits for your answer.',
}

function stopSentences({ stop, now, isAllWorkEnded }: SummaryInput): string[] {
  if (stop === null) return []
  const time = momentText(stop.at, now)
  const what =
    stop.why === null
      ? `The agent stopped before it finished, some time after ${time}.`
      : `The agent stopped at ${time}: ${stop.why}.`
  const isWaitingToContinue = stop.canContinue && !stop.isContinueSent && isAllWorkEnded

  return isWaitingToContinue ? [what, 'Nothing moves until you tell it to continue.'] : [what]
}

/**
 * Whether the agent got an answer that no reply of its own has followed. An answer pressed in the inbox counts once its
 * message arrived, and one the agent closed itself is one it has.
 */
function hasUnreadAnswer({ presence, ledger, lastActions }: Session): boolean {
  const lastReplyAt = presence.lastReplyAt ?? -Infinity

  return ledger.closed.some(c => {
    const last = lastActions[c.id]
    const isPressed = last?.at === c.at
    const hasArrived = !isPressed || last.delivery?.state === 'arrived'
    return c.how === 'answered' && c.at > lastReplyAt && hasArrived
  })
}

/** What the work does now, or null when the steps show it or another sentence says it. */
function goingText(x: SummaryInput): string | null {
  if (x.goal === null || x.goal.isMet || !x.goal.hasSteps || x.stop !== null) return null
  if (x.isAgentOnStep || x.openDialog !== null) return null
  const isWorking = x.isTurnRunning || x.isGoalWorkRunning
  if (isWorking && x.runningHeld !== null) return `“${x.runningHeld}” waits for you.`
  if (isWorking && x.runningUnseen !== null) return `The agent is on “${x.runningUnseen}”.`
  if (x.isTurnRunning) return 'The agent is working.'
  if (x.isGoalWorkRunning) return null
  if (!x.isStepHeld) return x.hold
  const end = newestTurnEnd(x.s.presence)
  const isWaiting = x.isAllWorkEnded && end?.how === 'finished'

  return isWaiting ? `The work stopped at ${momentText(end.at, x.now)} and waits for you.` : null
}

/**
 * The lines under the goal's bar, which say only what the page does not show at a glance. The bar and the steps show how
 * many are left, a step shows whom it waits on, and an ask has its own row. Each rests on something a host or the inbox model
 * saved, never on nothing being saved. Null when nothing is left to say. With no goal, they show only while the agent has
 * stopped, its own dialog waits on the person, or it has not heard that the person took the goal off.
 */
export function stepsSummary(x: SummaryInput): string | null {
  const isGoalOpen = x.goal !== null && !x.goal.isMet
  const waitingDialog = x.stop === null ? x.openDialog : null
  const isAnswerNews =
    !x.isPersonNeeded && x.goal !== null && x.stop === null && waitingDialog === null && hasUnreadAnswer(x.s)
  const sentences = [
    goalUnsentText(x.s, x.now),
    ...(isGoalOpen && x.goal?.hasSteps === false ? ['No steps yet.'] : []),
    ...(waitingDialog === null ? [] : [DIALOG_SENTENCE[waitingDialog]]),
    ...(isAnswerNews ? ['The agent has your answer.'] : []),
    ...stopSentences(x),
    goingText(x),
  ].filter(t => t !== null)

  return sentences.length === 0 ? null : sentences.join(' ')
}
