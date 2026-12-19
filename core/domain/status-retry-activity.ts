import type { Milestone, SessionStatus, Subject } from '../../types'
import type { Op } from './status'
import { findMilestone } from './status-goal-ops'
import { findSubject, isOpen } from './status-limits'

/** Words that say what is under way in place of where the work stands, as "fix in progress" or "review running". */
const ACTIVITY_WORDS = /\b(in progress|under ?way|review running)\b/i

/** The open subjects and milestones whose where it stands the answer wrote to say what is under way. */
type ActivityRows = { subjects: Subject[]; milestones: Milestone[] }

/**
 * The open subjects and milestones whose where it stands the answer wrote at `now` to say what is under way. A row the
 * answer only moved, by a WAS line or a DROP into it, keeps the text it had in `last`, so it is left out. Work that
 * waits on something outside the session may name a review that runs there.
 */
export function activityRows(last: SessionStatus | null, after: SessionStatus | null, now: number): ActivityRows {
  const isActivity = (x: Subject | Milestone, before: readonly (Subject | Milestone)[]) =>
    isOpen(x) &&
    x.status !== 'waits-on-other' &&
    x.changedAt === now &&
    before.find(b => b.id === x.id)?.text !== x.text &&
    ACTIVITY_WORDS.test(x.text)

  return {
    subjects: after?.subjects.filter(s => isActivity(s, last?.subjects ?? [])) ?? [],
    milestones: after?.milestones.filter(m => isActivity(m, last?.milestones ?? [])) ?? [],
  }
}

export const hasActivityRows = (rows: ActivityRows) => rows.subjects.length > 0 || rows.milestones.length > 0

export function activityAsk({ subjects, milestones }: ActivityRows): string {
  const list = (kind: string, rows: readonly (Subject | Milestone)[]) => rows.map(r => `${kind} ${r.name}: "${r.text}"`)
  const rows = [...list('subject', subjects), ...list('milestone', milestones)].join('; ')

  return `Where it stands says what is under way here, not the state of the work: ${rows}. Where it stands says what works so far and what is left, never what the agent or a child is doing: "Charts work, tables next", not "export in progress", and "Bookmarks work, history next", not "review running". When a piece has started and nothing in it works yet, say that: "rewrite started, not working". Write SET for each subject here and MILESTONE for each milestone, with its status and where it stands.`
}

/**
 * Whether the retry keeps `op` for `rows`: a SET or MILESTONE for one of them that keeps the status the answer gave it
 * in `after` and no longer says what is under way. The ask is about where the work stands, so a line that also changes
 * a status is left out, and the first answer's line stands.
 */
export function isActivityLine(op: Op, rows: ActivityRows, after: SessionStatus | null): boolean {
  if (after === null || (op.kind !== 'set' && op.kind !== 'milestone') || ACTIVITY_WORDS.test(op.text)) return false
  const row = op.kind === 'set' ? findSubject(after.subjects, op.ref) : findMilestone(after, op.name)
  const asked = op.kind === 'set' ? rows.subjects : rows.milestones

  return row !== null && row.status === op.status && asked.some(r => r.id === row.id)
}
