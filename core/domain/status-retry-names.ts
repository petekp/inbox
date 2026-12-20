import type { Milestone, SessionStatus } from '../../types'
import type { Op } from './status'
import { nameKey } from './status-limits'
import { milestoneKey } from './status-retry-goal'

/** The milestones an answer added under the bare name of a subject, as "Recency ranking" over the subject "Recency ranking". */
export function subjectNamedMilestones(last: SessionStatus | null, after: SessionStatus | null): Milestone[] {
  if (!after?.goal) return []
  const had = new Set((last?.milestones ?? []).map(m => m.id))
  const subjects = new Set(after.subjects.map(s => nameKey(s.name)))

  return after.milestones.filter(m => !had.has(m.id) && m.status !== 'dropped' && subjects.has(nameKey(m.name)))
}

export function subjectNameAsk(milestones: readonly Milestone[]): string {
  const list = milestones.map(m => `"${m.name}"`).join(', ')
  const each = milestones.length === 1 ? 'it' : 'each'

  return `Your answer names the milestone${milestones.length === 1 ? '' : 's'} ${list} with the bare name of a subject. A milestone's name says what is true once all its work is done, as "Agenda cached" for the subject "Agenda caching". Write again the GOAL or MILESTONE line that names ${each}, with ${each} named for its outcome and the other milestones of a GOAL line as they were, and SERVES for the work toward ${each}.`
}

export const isNameAgainLine = (op: Op) => op.kind === 'goal' || op.kind === 'milestone' || op.kind === 'serves'

export function isSubjectNamedPart(milestones: readonly Milestone[], op: Op): boolean {
  const keys = new Set(milestones.map(m => milestoneKey(m.name)))
  if (op.kind === 'goal') return op.milestones.some(m => keys.has(milestoneKey(m.name)))
  if (op.kind === 'milestone') return keys.has(milestoneKey(op.name))

  return op.kind === 'serves' && op.milestone !== null && keys.has(milestoneKey(op.milestone))
}
