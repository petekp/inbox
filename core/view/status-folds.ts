import type { GoalBlock, MilestoneRow } from './status-goal-page'
import type { StatusPage, StatusRow } from './status-page'

/** `rows` with each work fold that `isUnfolded` names by id followed by the rows it holds. */
export function unfoldedRows(rows: StatusRow[], isUnfolded: (id: string) => boolean): StatusRow[] {
  return rows.flatMap(r => (r.kind === 'work-fold' && isUnfolded(r.id) ? [r, ...r.rows] : [r]))
}

/** The milestones a look draws: none while one line names them. */
export const shownMilestones = (g: GoalBlock | null): MilestoneRow[] =>
  g === null || g.milestonesLine !== null ? [] : g.milestones

/**
 * Every row of the Status page's list in its order, with the work folds shut: the rows of each shown milestone, after
 * the subject drawn in its place, then the list after the goal.
 */
export function statusListRows(page: StatusPage): StatusRow[] {
  const underGoal = shownMilestones(page.goal).flatMap(m => [...(m.subject ? [m.subject] : []), ...m.rows])

  return [...underGoal, ...page.rows]
}

/** `statusListRows` with the rows of every work fold after its line, whether or not the person has it open. */
export function everyStatusRow(page: StatusPage): StatusRow[] {
  return unfoldedRows(statusListRows(page), () => true)
}
