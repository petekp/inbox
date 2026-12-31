import { LINE_LEADING_PT } from '../../core/view/layout'
import { partPt } from '../../core/view/row-parts'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { HOLD_MS } from './block-glide'
import { isOpenRow } from './blocks'
import type { Block, Button, RowBlock } from './blocks'
import type { Sizes } from './heights'
import { TIMED_H } from './paint-timer'

/**
 * A row's Undo or Cancel that went while the row stays: the button as last drawn, and when it has faded out, so its
 * space starts to shut.
 */
export type UndoLeft = { button: Button; shutsAt: number }

/** The space above a row's Undo or Cancel, under the row's result. */
export const UNDO_GAP = partPt('titleStatus', 'undo')

/** The height of the line a row's Undo or Cancel takes, with the space above it and under it. */
export const UNDO_LINE_H = UNDO_GAP + TIMED_H + LINE_LEADING_PT

/** The Undo or Cancel of a settled row, which has a line of its own under the row's result. */
export const undoOf = (r: RowBlock): Button | undefined =>
  r.settled === null ? undefined : r.buttons.find(b => b.runsOutAt !== undefined)

const endsAt = (u: UndoLeft): number => u.shutsAt + HEIGHT_SETTLE_MS

/**
 * The Undo or Cancel that left the row `b`, last drawn as `was`, while it fades out and its space shuts. A button
 * whose time ran out before the row's block dropped it has been fading since then. A row that changes form,
 * `isSwapping`, takes the button away with the form it leaves.
 */
export function stepUndoLeft(
  last: UndoLeft | null,
  was: Block | undefined,
  b: Block,
  now: number,
  isSwapping: boolean,
): UndoLeft | null {
  if (b.kind !== 'row' || isOpenRow(b) || undoOf(b) !== undefined || isSwapping) return null
  if (last !== null) return now < endsAt(last) ? last : null
  const button = was?.kind === 'row' ? undoOf(was) : undefined
  if (button === undefined) return null
  const goneAt = button.isOut ? now : Math.min(now, button.runsOutAt ?? now)

  return { button: { ...button, isSpent: true }, shutsAt: Math.max(now, goneAt + HOLD_MS) }
}

export const undoLeftTimes = (u: UndoLeft | null): number[] => (u === null ? [] : [u.shutsAt, endsAt(u)])

/** The key the line of a row's Undo or Cancel is measured under. */
export const undoLineId = (id: string): string => `undo line ${id}`

/** As `heldLineDrop`, for the line of the Undo or Cancel that left, while it shuts. */
export const undoDrop = (id: string, left: UndoLeft | null, now: number, heights: Sizes): number =>
  left !== null && now >= left.shutsAt ? (heights.get(undoLineId(id)) ?? 0) : 0
