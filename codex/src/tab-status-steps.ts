import { milestoneRows, shownMilestones, unfoldedRows } from '../../core/view/status-folds'
import { isGoalBarShown } from '../../core/view/goal-bar'
import type { GoalBar } from '../../core/view/goal-bar'
import { goalEditOf } from '../../core/view/status-keys'
import { goalNotes } from '../../core/view/status-goal-page'
import type { MilestoneRow } from '../../core/view/status-goal-page'
import type { StatusPage, StatusRow } from '../../core/view/status-page'
import { WAS_LEVEL } from '../../core/view/status-page-parts'
import { tabState } from './tab-state'
import { goalLineMotion, statusRowMotion } from './tab-motion-keys'
import { isParentFolded } from './tab-status-fold'
import { stepLines } from './tab-line-steps'
import type { TextLine } from './tab-line-steps'
import { stepFolded } from './tab-work-fold-steps'

/** A line of the goal's list: a milestone, or a row under one. */
type GoalLine = { id: string; milestone: MilestoneRow } | { id: string; row: StatusRow }

/**
 * The Status page's lists as the tab draws them, with the lines still leaving in the places they had: the goal's
 * progress bar, the lines under the goal's text, the line that names a met goal's milestones, the goal's milestones with their rows, the Later label
 * above the first milestone that starts later, and the rows after the goal.
 */
export type DrawnStatus = {
  bar: BarLine[]
  head: TextLine[]
  milestonesLine: TextLine[]
  goal: GoalLine[]
  later: LaterLine[]
  rows: StatusRow[]
  folded: ReturnType<typeof stepFolded>
}

/** The Later label, keyed by the milestone it sits above. A label that moves to another milestone leaves and enters. */
type LaterLine = { id: string }

/** The goal's progress bar, under one id for every goal, so a new goal's bar takes the place of the last one's. */
type BarLine = { id: string; bar: GoalBar }

export { goalLineMotion, statusRowMotion }
export const barMotion = (id: string) => `goal-${id}`
export const goalHeadMotion = (id: string) => `head-${id}`
export const metLineMotion = (id: string) => `met-${id}`
export const laterMotion = (id: string) => `later-${id}`

/** The id of the goal's Prev line among the lines under its text. Its text is what the goal was. */
export const GOAL_WAS_LINE = 'was'

/** Milestones with the rows each draws, in draw order. */
const milestoneLines = (milestones: MilestoneRow[]): GoalLine[] =>
  milestones.flatMap(m => [
    { id: m.id, milestone: m },
    ...milestoneRows(m, isParentFolded).map(r => ({ id: r.id, row: r })),
  ])

/** The Later label, above the first milestone it draws that waits under it. */
const laterLines = (milestones: MilestoneRow[]): LaterLine[] => {
  const first = milestones.find(m => m.startsLater)

  return first ? [{ id: first.id }] : []
}

/** The lines under the goal's text: where it stands now, then what it was. */
function goalHead(page: StatusPage): TextLine[] {
  return goalNotes(page.goal).map(n =>
    n.kind === 'was' ? { id: GOAL_WAS_LINE, text: n.text, level: WAS_LEVEL } : { id: 'now', text: n.text },
  )
}

/**
 * Steps the Status page's lines through the row states, as `stepLists` does for the rows of the other tabs. A first
 * draw of the Status draws every line at rest.
 */
export function stepStatus(page: StatusPage, now: number, changed: Set<string>, kept: Set<string>): DrawnStatus {
  const last = tabState.lastStatus
  const metLine = page.goal?.milestonesLine ?? null
  const bar = isGoalBarShown(goalEditOf(tabState.ui)) ? (page.goal?.bar ?? null) : null
  const milestones = shownMilestones(page.goal)

  const goal = stepLines(milestoneLines(milestones), last?.goal, goalLineMotion, now, changed, kept)
  const rows = stepLines(
    unfoldedRows(page.rows, () => false, isParentFolded),
    last?.rows,
    statusRowMotion,
    now,
    changed,
    kept,
  )

  return {
    bar: stepLines(bar === null ? [] : [{ id: 'progress', bar }], last?.bar, barMotion, now, changed, kept),
    head: stepLines(goalHead(page), last?.head, goalHeadMotion, now, changed, kept),
    milestonesLine: stepLines(
      metLine === null ? [] : [{ id: 'milestones', text: metLine }],
      last?.milestonesLine,
      metLineMotion,
      now,
      changed,
      kept,
    ),
    goal,
    later: stepLines(laterLines(milestones), last?.later, laterMotion, now, changed, kept),
    rows,
    folded: stepFolded(rows, last?.folded, now, changed, kept),
  }
}
