import { MILESTONES_MAX } from '../domain/status-limits'
import { cellWidth } from '../domain/text'
import type { StatusTone } from './help'
import type { MilestoneRow } from './status-goal-page'

/** What a segment says of its milestone: finished, under way, or still to come. */
type GoalSegmentState = 'done' | 'under-way' | 'to-come'

/** One milestone's segment of the goal's progress bar. */
export type GoalSegment = {
  state: GoalSegmentState
  /**
   * `success` on every segment of a met goal, and the tone of the ask that holds an open milestone up. Null otherwise: a
   * look then draws the segment in its own color for `state`.
   */
  tone: StatusTone
}

/**
 * The goal's progress bar: one segment for each milestone, in the order the milestones draw. A look keys a segment by its
 * place, not by its milestone, so a milestone that finishes out of order fills the next segment and moves none.
 */
export type GoalBar = {
  segments: GoalSegment[]
  /** How many equal parts the bar's full width has. A segment takes one, so an added milestone moves none before it. */
  slots: number
  /** What draws after the last segment, as "2 of 4". */
  count: string
  /** What a screen reader says for the bar, as "2 of 4 milestones done". */
  label: string
}

const stateOf = (m: MilestoneRow): GoalSegmentState =>
  m.place === 'done' ? 'done' : m.place === 'now' ? 'under-way' : 'to-come'

const heldTone = (m: MilestoneRow): StatusTone => (m.tone === 'needsYou' || m.tone === 'tasks' ? m.tone : null)

/** The bar of a goal with `milestones`. A dropped milestone counts in none of it. Null while no milestone is left. */
export function goalBar(milestones: readonly MilestoneRow[], isMet: boolean): GoalBar | null {
  const kept = milestones.filter(m => m.place !== 'dropped')
  if (kept.length === 0) return null
  const done = kept.filter(m => m.place === 'done').length
  const count = `${done} of ${kept.length}`

  return {
    segments: kept.map(m => ({ state: stateOf(m), tone: isMet ? 'success' : heldTone(m) })),
    slots: Math.max(MILESTONES_MAX, kept.length),
    count,
    label: `${count} ${kept.length === 1 ? 'milestone' : 'milestones'} done`,
  }
}

/** The cells between two segments, in the terminal and omp. */
export const SEGMENT_GAP_CELLS = 1
/** The cells between the last segment and the count. */
export const BAR_COUNT_GAP_CELLS = 2

/** The line the terminal and omp draw a segment with. One under way is as thick as a finished one, in a fainter color. */
export const SEGMENT_LINES: Record<GoalSegmentState, string> = { done: '━', 'under-way': '━', 'to-come': '─' }

/**
 * How many cells each segment takes in a line `columns` wide whose segments stand `gap` cells apart, with room for the
 * count after a bar with every slot filled.
 */
export function segmentWidth(bar: GoalBar, columns: number, gap: number): number {
  const gaps = (bar.slots - 1) * gap + BAR_COUNT_GAP_CELLS

  return Math.max(1, (columns - gaps - cellWidth(bar.count)) / bar.slots)
}

/** `segmentWidth` in whole cells, for the terminal and omp. */
export const segmentCells = (bar: GoalBar, columns: number): number =>
  Math.floor(segmentWidth(bar, columns, SEGMENT_GAP_CELLS))
