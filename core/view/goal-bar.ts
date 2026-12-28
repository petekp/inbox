import { MILESTONES_MAX } from '../domain/status-limits'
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
  /** What a screen reader says for the bar, as "2 of 4 steps done". */
  label: string
}

export const segmentStateOf = (m: MilestoneRow): GoalSegmentState =>
  m.place === 'done' ? 'done' : m.place === 'now' ? 'under-way' : 'to-come'

const heldTone = (m: MilestoneRow): StatusTone => (m.tone === 'needsYou' || m.tone === 'tasks' ? m.tone : null)

/** What the person does with the goal's text: `typing` while its field is open, `saving` while the goal they typed is on its way to the session, else null. */
export type GoalEdit = 'typing' | 'saving' | null

/**
 * Whether a look draws the goal's bar. It counts the milestones of the goal the field would replace, so it goes as the
 * field opens and stays away until the typed goal shows.
 */
export const isGoalBarShown = (edit: GoalEdit): boolean => edit === null

/** The bar with `segments`, or null with none. */
export function barOf(segments: GoalSegment[]): GoalBar | null {
  if (segments.length === 0) return null
  const done = segments.filter(s => s.state === 'done').length

  return {
    segments,
    slots: Math.max(MILESTONES_MAX, segments.length),
    label: `${done} of ${segments.length} ${segments.length === 1 ? 'step' : 'steps'} done`,
  }
}

/** The bar of a goal with `milestones`. A dropped milestone counts in none of it. Null while no milestone is left. */
export function goalBar(milestones: readonly MilestoneRow[], isMet: boolean): GoalBar | null {
  const kept = milestones.filter(m => m.place !== 'dropped')

  return barOf(kept.map(m => ({ state: segmentStateOf(m), tone: isMet ? 'success' : heldTone(m) })))
}

/** The cells between two segments, in the terminal and omp. */
export const SEGMENT_GAP_CELLS = 1

/** The line the terminal and omp draw a segment with. One under way is as thick as a finished one, in a fainter color. */
export const SEGMENT_LINES: Record<GoalSegmentState, string> = { done: '━', 'under-way': '━', 'to-come': '─' }

/**
 * The whole cells of the segment in slot `n`, for the terminal and omp. The cells that do not divide evenly go one each to
 * slots along the bar, so a full bar still reaches the line's end.
 */
export function segmentCells(bar: GoalBar, columns: number, n: number): number {
  const cells = columns - (bar.slots - 1) * SEGMENT_GAP_CELLS
  const endOf = (slot: number) => Math.floor((cells * slot) / bar.slots)

  return Math.max(1, endOf(n + 1) - endOf(n))
}
