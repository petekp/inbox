import type { GoalRefusal, SessionStatus } from '../../types'
import { goalLeftFor, holdingSubjects, lastProgressAt } from './status-goal-gate'
import { MILESTONES_MAX, MILESTONES_MIN } from './status-limits'
import { duration } from './text'

/** The line that says why the last GOAL or RETIRE line was refused, or null while the reason no longer holds. */
export function refusedLine(o: SessionStatus, now: number): string | null {
  const r = o.goalRefused
  const g = o.goal
  if (r === null || g === null) return null
  const line = r.line.toUpperCase()
  const texts: Record<GoalRefusal['why'], () => string | null> = {
    typed: () => 'the person typed this goal, so it is theirs until it is met.',
    'agent-set': () =>
      'the agent set this goal and its milestones, so they stay until it is met or the agent changes them.',
    met: () => 'the goal is met. It stays until GOAL sets the next one.',
    'work-open': () => {
      const open = holdingSubjects(o, now)
      const unplaced = open.filter(s => r.unplaced?.includes(s.id))
      const revise =
        r.line === 'goal'
          ? " When the person cut part of the goal's outcome or named one it lacks, write GOAL for the outcome the person gave instead: name again in the same words each milestone it keeps, add one for each outcome the person named, with SERVES for the work toward it, and write SERVES to - for the work of each milestone it leaves out."
          : ''
      if (unplaced.length > 0)
        return `it leaves this open work with no open milestone: ${unplaced.map(s => s.name).join(', ')}. If the person cut that work's milestone, write GOAL again with ${unplaced.map(s => `SERVES: ${s.id} | -`).join(' and ')} in the same answer. If that work is done, write DONE for it, then GOAL again. Else keep the goal and write no GOAL.`
      return open.length === 0
        ? null
        : `the goal's work is still open: ${open.map(s => s.name).join(', ')}. In the same answer, close that work with DONE or DROP, or write SERVES to - for work the goal does not need, then write ${line} again.${revise}`
    },
    moved: () =>
      goalLeftFor(o, now) !== null
        ? null
        : `the work has not left the goal: it moved ${duration(now - lastProgressAt(o, g))} ago. When its outcome happened, write DONE for each open milestone instead, so it is met. Else write ${line} once this line says no work for a time.`,
    'no-work': () =>
      "no open subject is outside the goal, so there is no work for a new one. Write NEW for the new goal's work in the same answer.",
    'idle-work': () =>
      'the only open work it names has sat queued or waiting for hours. Write GOAL only for work under way or an outcome still to come.',
    restates: () => 'it restates the goal, the goal before it, or a removed goal.',
    'few-milestones': () => `a goal needs ${MILESTONES_MIN} to ${MILESTONES_MAX} milestones.`,
  }
  const text = texts[r.why]()

  return text === null ? null : `${line} refused: ${text}`
}
