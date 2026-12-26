import { enterDelayMs } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'
import { aimNow, reAimSpring } from './box-aims'
import type { SpringAim } from './box-aims'
import { NEXT_FRAME_MS } from './block-glide'

/**
 * A row's panel space, the part of its box that holds the panel, as the look springs it: `from` is its spring at `at`,
 * the draw that last set its target, and `to` that target, so a move that turns back counts from where it really is.
 */
export type PanelSpace = SpringAim

/** Where the panel space is at `now`, and how fast it moves. */
export const spaceNow = (s: PanelSpace, now: number): SpringState => aimNow(s, now)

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
export const aimSpace = (last: PanelSpace | null, to: number, now: number): PanelSpace => reAimSpring(last, to, now)

/** When `space` is nearly at its height, a frame after its draw at the soonest, so lines in it may fade in. */
export const spaceFadesAt = (space: PanelSpace): number =>
  space.at + Math.max(NEXT_FRAME_MS, enterDelayMs(space.to, space.from))
