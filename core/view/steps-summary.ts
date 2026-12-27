import type { Dialog, Session } from '../../types'
import { lostTurn, newestTurnEnd } from '../domain/presence'
import { resumableStop, resumeOf, stopText } from './banners'
import { momentText } from './moment-text'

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

/** What holds up a step that waits on no ask. `text` is null when a row under the step says it. */
export type StepHold = { text: string | null }

type SummaryInput = {
  s: Session
  now: number
  goal: { isMet: boolean; hasSteps: boolean } | null
  /** Whether an ask or a delegate waits on the person. Each one has its own row, so no sentence says it. */
  isPersonNeeded: boolean
  stop: StepsStop | null
  isAnythingRunning: boolean
  /** Whether work that may serve the goal runs. Work the Status call placed outside the goal does not count. */
  isGoalWorkRunning: boolean
  hold: StepHold | null
  isTurnRunning: boolean
  /** Whether a step shows "Agent" beside it. */
  isAgentShown: boolean
  /** The work under way that no step shows with "Agent" beside it, by name. Null with none, or with several behind a fold. */
  runningUnseen: string | null
  /** Whether an open ask holds up a step. */
  isStepHeld: boolean
  /** Whether the page can promise that nothing else needs the person, from `StepsKnown`. */
  isNothingElsewhere: boolean
  openDialog: Dialog['kind'] | null
}

const NOTHING_NEEDED_SENTENCE = 'Nothing needs you now.'

const DIALOG_SENTENCE: Record<Dialog['kind'], string> = {
  permission: 'The agent waits for your permission.',
  question: 'The agent waits for your answer.',
}

/** `summary` without its promise that nothing needs the person, for a look that lost touch with the session after it was built. */
export function summaryOutOfTouch(summary: string | null): string | null {
  const rest = (summary ?? '').replace(NOTHING_NEEDED_SENTENCE, '').trim()

  return rest === '' ? null : rest
}

function stopSentences({ stop, now, isAnythingRunning }: SummaryInput): string[] {
  if (stop === null) return []
  const time = momentText(stop.at, now)
  const what =
    stop.why === null
      ? `The agent stopped before it finished, some time after ${time}.`
      : `The agent stopped at ${time}: ${stop.why}.`
  const isWaitingToContinue = stop.canContinue && !stop.isContinueSent && !isAnythingRunning

  return isWaitingToContinue ? [what, 'Nothing moves until you tell it to continue.'] : [what]
}

/** Whether the agent holds an answer that no reply of its own has followed. */
function hasUnreadAnswer({ presence, ledger }: Session): boolean {
  const lastReplyAt = presence.lastReplyAt ?? -Infinity

  return ledger.closed.some(c => c.how === 'answered' && c.at > lastReplyAt)
}

/** Says that nothing needs the person, except while a hold stops the goal, since it may be theirs to clear. */
function nothingNeededSentences({ s, isNothingElsewhere }: SummaryInput, hold: StepHold | null): string[] {
  const nothing = hold === null && isNothingElsewhere ? [NOTHING_NEEDED_SENTENCE] : []
  const answered = hasUnreadAnswer(s) ? ['The agent has your answer.'] : []

  return [...nothing, ...answered]
}

/** What the work does now, or null when the steps show it or another sentence says it. */
function goingText(x: SummaryInput, hold: StepHold | null): string | null {
  if (x.goal === null || x.goal.isMet || !x.goal.hasSteps || x.stop !== null) return null
  if (x.isAgentShown || x.openDialog !== null) return null
  const isWorking = x.isTurnRunning || x.isGoalWorkRunning
  if (isWorking && x.runningUnseen !== null) return `The agent is on “${x.runningUnseen}”.`
  if (x.isTurnRunning) return 'The agent is working.'
  if (x.isGoalWorkRunning) return null
  if (hold !== null) return hold.text
  if (!x.isStepHeld) return x.isPersonNeeded ? null : 'Nothing is moving on the goal.'
  const end = newestTurnEnd(x.s.presence)

  return end?.how === 'finished'
    ? `The work stopped at ${momentText(end.at, x.now)} and waits for you.`
    : 'The work waits for you.'
}

/**
 * The lines under the goal's bar, which say only what the page does not show at a glance. The bar and the steps show how
 * many are left, a step shows who has it, and an ask has its own row. Null when nothing is left to say. With no goal,
 * they show only while the agent has stopped or its own dialog waits on the person.
 */
export function stepsSummary(x: SummaryInput): string | null {
  const isGoalOpen = x.goal !== null && !x.goal.isMet
  const isGoalIdle = isGoalOpen && x.stop === null && !x.isTurnRunning && !x.isGoalWorkRunning && !x.isAgentShown
  const hold = isGoalIdle && !x.isStepHeld ? x.hold : null
  const waitingDialog = x.stop === null ? x.openDialog : null
  const isNothingNeeded = !x.isPersonNeeded && x.goal !== null && x.stop === null && waitingDialog === null
  const sentences = [
    ...(isGoalOpen && x.goal?.hasSteps === false ? ['No steps yet.'] : []),
    ...(waitingDialog === null ? [] : [DIALOG_SENTENCE[waitingDialog]]),
    ...(isNothingNeeded ? nothingNeededSentences(x, hold) : []),
    ...stopSentences(x),
    goingText(x, hold),
  ].filter(t => t !== null)

  return sentences.length === 0 ? null : sentences.join(' ')
}
