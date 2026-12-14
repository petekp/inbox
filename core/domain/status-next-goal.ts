import type { SessionStatus } from '../../types'
import type { StatusAnswer } from './status'
import { isOpen } from './status-limits'

/** Whether a goal is set and not met. */
export const hasRunningGoal = (o: SessionStatus): boolean => o.goal !== null && o.goal.metAt === null

/** Whether the Status call is asked for the next goal: no goal runs, as before the first goal or once the goal is met. */
export const isNextGoalAsked = (o: SessionStatus | null): boolean => o === null || !hasRunningGoal(o)

/** The work a next-goal answer judged: the goal and whether it is met, the open subjects and the open asks. */
function nextGoalWork(o: SessionStatus, askIds: ReadonlySet<string>): string {
  const goal = o.goal ? `${o.goal.text} ${o.goal.metAt === null ? 'running' : 'met'}` : 'none'
  const open = o.subjects.filter(isOpen).map(s => `${s.id} ${s.status}`)

  return [goal, open.sort().join(', '), [...askIds].sort().join(', ')].join(' | ')
}

/**
 * Whether the call is not asked once more for the next goal while the work stays as it was: the call answered
 * `GOAL: -` for it, or the person removed the goal while it stood.
 */
export const isNextGoalDeclined = (o: SessionStatus, askIds: ReadonlySet<string>): boolean =>
  o.noGoalFor === nextGoalWork(o, askIds)

/** `o` with the work it holds noted, so the call is not asked once more for the next goal while that work stays. */
export const withNoGoalFor = (o: SessionStatus, askIds: ReadonlySet<string>): SessionStatus => ({
  ...o,
  noGoalFor: nextGoalWork(o, askIds),
})

/** `o` after `answer`, noting the work it judged when it answered `GOAL: -` while asked for the next goal. */
export function withNoGoalNoted(o: SessionStatus, answer: StatusAnswer, askIds: ReadonlySet<string>): SessionStatus {
  const isDeclined = answer.kind === 'ops' && answer.ops.some(op => op.kind === 'no-goal') && isNextGoalAsked(o)

  return isDeclined ? withNoGoalFor(o, askIds) : o
}

/** Whether `answer` gives the next goal the call was asked for: a GOAL line with an outcome or -. */
export const answersNextGoal = (answer: StatusAnswer): boolean =>
  answer.kind === 'ops' && answer.ops.some(op => op.kind === 'goal' || op.kind === 'no-goal')
