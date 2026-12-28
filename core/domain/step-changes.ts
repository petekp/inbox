import type { Absence, SessionStatus } from '../../types'
import { stepsAt } from './presence'

/** What happened to the goal's steps between two moments, by name. */
export type StepChanges = {
  finished: string[]
  dropped: string[]
  added: string[]
  reopened: string[]
  addedAndFinished: string[]
}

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
  const names = new Map(o.milestones.map(m => [m.id, m.name]))
  const isAnyGone = Object.keys(then).some(id => !(id in since)) || Object.keys(since).some(id => !names.has(id))
  if (isAnyGone) return null

  const namesWhere = (test: (was: string | undefined, is: string) => boolean) =>
    Object.entries(since).flatMap(([id, is]) => (test(then[id], is) ? [names.get(id) ?? ''] : []))

  return {
    finished: namesWhere((was, is) => was === 'open' && is === 'done'),
    dropped: namesWhere((was, is) => was === 'open' && is === 'dropped'),
    added: namesWhere((was, is) => was === undefined && is === 'open'),
    reopened: namesWhere((was, is) => was !== undefined && was !== 'open' && is === 'open'),
    addedAndFinished: namesWhere((was, is) => was === undefined && is === 'done'),
  }
}
