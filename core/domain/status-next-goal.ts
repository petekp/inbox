import type { SessionStatus, Subject } from '../../types'
import type { StatusAnswer } from './status'
import { isOpen } from './status-limits'

/** Whether a goal is set and not met. */
export const hasRunningGoal = (o: SessionStatus): boolean => o.goal !== null && o.goal.metAt === null

/** Whether the Status call is asked for the next goal: no goal runs, as before the first goal or once the goal is met. */
export const isNextGoalAsked = (o: SessionStatus | null): boolean => o === null || !hasRunningGoal(o)

/** The open subjects and the state of each, which changes when the work does. */
export const openWork = (subjects: readonly Subject[]): string =>
  subjects
    .filter(isOpen)
    .map(s => `${s.id} ${s.status}`)
    .sort()
    .join(', ')

/** The work a next-goal answer judged: the goal and whether it is met, the open subjects and the open asks. */
function nextGoalWork(o: SessionStatus, askIds: ReadonlySet<string>): string {
  const goal = o.goal ? `${o.goal.text} ${o.goal.metAt === null ? 'running' : 'met'}` : 'none'

  return [goal, openWork(o.subjects), [...askIds].sort().join(', ')].join(' | ')
}

/**
 * Whether the call is not asked once more for the next goal while the work stays as it was: the call answered
 * `GOAL: -` for it, or the person removed the goal while it stood.
 */
export const isNextGoalDeclined = (o: SessionStatus, askIds: ReadonlySet<string>): boolean =>
  o.noGoalFor === nextGoalWork(o, askIds)

/** `o` with the work it holds noted, so the call is not asked once more for the next goal while that work stays. */
const withNoGoalFor = (o: SessionStatus, askIds: ReadonlySet<string>): SessionStatus => ({
  ...o,
  noGoalFor: nextGoalWork(o, askIds),
})

/**
 * `o` after the person removed its goal, with the work it holds noted. While that work stays, the call is not asked once
 * more for a goal, and the agent sets none unless the person asked.
 */
export const withGoalRemovedFor = (o: SessionStatus, askIds: ReadonlySet<string>): SessionStatus => ({
  ...withNoGoalFor(o, askIds),
  goalRemovedFor: openWork(o.subjects),
})

/** Whether the person removed the goal and the work has not changed since. An ask the agent records is no change to the work. */
export const isGoalRemovedForWork = (o: SessionStatus): boolean =>
  o.goal === null && o.goalRemovedFor === openWork(o.subjects)

/**
 * `o` after an answer. Work that changed lifts the removal for good, so a later state that looks the same does not
 * bring it back. An answer from a call that read the Status before the removal, `isReadBefore`, tells of work the person
 * knew when they removed the goal, so the removal then holds for the work as that answer leaves it.
 */
export function withRemovalChecked(o: SessionStatus, isReadBefore: boolean): SessionStatus {
  const work = openWork(o.subjects)
  if (o.goalRemovedFor === undefined || o.goalRemovedFor === work) return o
  if (isReadBefore) return { ...o, goalRemovedFor: work }
  const { goalRemovedFor: _, ...rest } = o

  return rest
}

/** Whether `answer` says no goal comes next: a `GOAL: -` line, or a suggestion with no GOAL line. */
const declinesNextGoal = (answer: StatusAnswer): boolean =>
  answer.kind === 'ops' &&
  (answer.ops.some(op => op.kind === 'no-goal') ||
    (answer.ops.some(op => op.kind === 'suggest') && !answer.ops.some(op => op.kind === 'goal')))

/** `o` after `answer`, noting the work it judged when it named no next goal while asked for one. */
export function withNoGoalNoted(o: SessionStatus, answer: StatusAnswer, askIds: ReadonlySet<string>): SessionStatus {
  return declinesNextGoal(answer) && isNextGoalAsked(o) ? withNoGoalFor(o, askIds) : o
}

/** Whether `answer` gives the next goal the call was asked for, or says none comes next. */
export const answersNextGoal = (answer: StatusAnswer): boolean =>
  declinesNextGoal(answer) || (answer.kind === 'ops' && answer.ops.some(op => op.kind === 'goal'))
