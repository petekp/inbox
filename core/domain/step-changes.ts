import type { Absence, Milestone, SessionStatus } from '../../types'
import { stepsAt } from './presence'

/** What happened to the goal's steps between two moments. Each step is in one list, by where it stood at the end. */
export type StepChanges = { finished: Milestone[]; dropped: Milestone[]; added: Milestone[]; reopened: Milestone[] }

/**
 * The steps' changes from the start of `absence` until the person had read them, or until now. Null when the goal is
 * another one, or when a saved step is gone, since its change could then not be named.
 */
export function stepChanges(o: SessionStatus, absence: Absence, now: number): StepChanges | null {
  const after = absence.read ?? stepsAt(o, now)
  const isSameGoal = absence.goalSetAt !== null && absence.goalSetAt === after.goalSetAt
  if (!isSameGoal || absence.steps === null || after.steps === null) return null
  const then = absence.steps
  const since = after.steps
  const stepIds = new Set(o.milestones.map(m => m.id))
  const isAnyGone = Object.keys(then).some(id => !(id in since)) || Object.keys(since).some(id => !stepIds.has(id))
  if (isAnyGone) return null

  const stepsWhere = (test: (was: string | undefined, is: string | undefined) => boolean) =>
    o.milestones.filter(m => m.id in since && test(then[m.id], since[m.id]))

  return {
    finished: stepsWhere((was, is) => was !== 'done' && is === 'done'),
    dropped: stepsWhere((was, is) => was !== 'dropped' && is === 'dropped'),
    added: stepsWhere((was, is) => was === undefined && is === 'open'),
    reopened: stepsWhere((was, is) => was !== undefined && was !== 'open' && is === 'open'),
  }
}
