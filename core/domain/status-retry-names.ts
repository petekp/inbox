import type { Milestone, SessionStatus, Subject } from '../../types'
import type { Op } from './status'
import { nameKey } from './status-limits'
import { milestoneKey } from './status-retry-goal'

/**
 * The milestones an answer added under the bare name of a subject, as "Recency ranking" over the subject "Recency
 * ranking". A milestone named as one of `last` was is not added: a GOAL line that revises the goal must keep it in the
 * same words while it holds open work.
 */
export function subjectNamedMilestones(last: SessionStatus | null, after: SessionStatus | null): Milestone[] {
  if (!after?.goal) return []
  const had = new Set((last?.milestones ?? []).filter(m => m.status !== 'dropped').map(m => nameKey(m.name)))
  const subjects = new Set(after.subjects.map(s => nameKey(s.name)))

  return after.milestones.filter(
    m => !had.has(nameKey(m.name)) && m.status !== 'dropped' && subjects.has(nameKey(m.name)),
  )
}

/**
 * Whether `fixed`, the Status after the first answer with a retry's lines in place of its lines for `named`, names
 * fewer milestones after subjects than `after`, the Status after the first answer alone. The goal `after` holds must
 * still run as that answer set or kept it, and each subject that served one of `named` must still serve a milestone.
 */
export function isNamingFixed(
  last: SessionStatus | null,
  after: SessionStatus | null,
  fixed: SessionStatus | null,
  named: readonly Milestone[],
): boolean {
  if (!after?.goal || !fixed?.goal || fixed.goal.setAt !== after.goal.setAt) return false
  const ids = new Set(named.map(m => m.id))
  const servesMilestone = (s: Subject) =>
    fixed.milestones.some(m => m.id === fixed.serves[s.id] && m.status !== 'dropped')
  const isWorkKept = after.subjects.every(s => !ids.has(after.serves[s.id] ?? '') || servesMilestone(s))

  return isWorkKept && subjectNamedMilestones(last, fixed).length < named.length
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
