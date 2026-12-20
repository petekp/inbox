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
 * Whether a retry's lines named `named`, the milestones the first answer named after subjects, for their outcomes.
 * `fixed` is the Status after the first answer with the retry's lines in place of its lines for `named`, and `bare` the
 * same without the retry's GOAL, MILESTONE and SERVES lines. The goal `after` holds must still run as the first answer
 * set or kept it, and fewer milestones are named after subjects. The retry's lines must change the page: `fixed` names
 * a milestone `bare` lacks, and each subject that served one of `named` serves another milestone than on `bare`.
 */
export function isNamingFixed(
  last: SessionStatus | null,
  after: SessionStatus | null,
  { bare, fixed }: { bare: SessionStatus | null; fixed: SessionStatus | null },
  named: readonly Milestone[],
): boolean {
  if (!after?.goal || !fixed?.goal || fixed.goal.setAt !== after.goal.setAt) return false
  const kept = (o: SessionStatus | null) => (o?.milestones ?? []).filter(m => m.status !== 'dropped')
  const servedName = (o: SessionStatus | null, s: Subject) => {
    const m = kept(o).find(x => x.id === o?.serves[s.id])
    return m && nameKey(m.name)
  }
  const bareNames = new Set(kept(bare).map(m => nameKey(m.name)))
  const isNameAdded = kept(fixed).some(m => !bareNames.has(nameKey(m.name)))
  const ids = new Set(named.map(m => m.id))
  const isWorkMoved = after.subjects
    .filter(s => ids.has(after.serves[s.id] ?? ''))
    .every(s => servedName(fixed, s) !== undefined && servedName(fixed, s) !== servedName(bare, s))

  return isNameAdded && isWorkMoved && subjectNamedMilestones(last, fixed).length < named.length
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
