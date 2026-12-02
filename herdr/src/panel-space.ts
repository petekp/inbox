import { HEIGHT_SPRING, springStep } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'
import { isSameAim } from './box-aims'

/**
 * A row's panel space, the part of its box that holds the panel, as the look springs it: `box` is its spring at `at`,
 * the draw that last set its target, and `to` that target, so a move that turns back counts from where it really is.
 */
export type PanelSpace = { box: SpringState; at: number; to: number }

/** Where the panel space is at `now`, and how fast it moves. */
export const spaceNow = (s: PanelSpace, now: number): SpringState => springStep(s.box, s.to, now - s.at)

/**
 * Whether `space` aims taller than `rest`, the space it last rested at, by more than the height spring's rest distance,
 * so a measure that differs from the last only in its last digits is no growth.
 */
export const isGrowingFrom = (rest: PanelSpace | null, space: PanelSpace): boolean =>
  rest !== null && space.to > rest.to + HEIGHT_SPRING.epsilon

/**
 * The panel space with its target set to `to` px in this draw, from where it is, or at rest there if it is new. A target
 * the paint's `BoxAims` counts as the same aim keeps the last one, so the panel's fade waits from the draw the paint's does.
 */
export function aimSpace(last: PanelSpace | null, to: number, now: number): PanelSpace {
  if (last === null) return { box: { x: to, v: 0 }, at: now, to }

  return isSameAim(to, last.to) ? last : { box: spaceNow(last, now), at: now, to }
}
