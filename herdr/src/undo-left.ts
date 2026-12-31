import { LINE_LEADING_PT } from '../../core/view/layout'
import { resultWordsPt } from '../../core/view/response'
import { partPt } from '../../core/view/row-parts'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { HOLD_MS } from './block-glide'
import { isOpenRow } from './blocks'
import type { Block, Button, RowBlock } from './blocks'
import type { Sizes } from './heights'
import { BUTTON_H } from './paint-theme'

/**
 * A row's Undo or Cancel that went while the row stays: the button as last drawn, how far in the result's words started
 * then, when it has faded out, and when its space starts to shut, or null while the row keeps the space (`RowBlock.settled.keepsUndoSpace`).
 */
export type UndoLeft = { button: Button; wordsAt: number; fadedAt: number; shutsAt: number | null }

/** The space above a row's Undo or Cancel, under the row's result. */
export const UNDO_GAP = partPt('titleStatus', 'undo')

/** The height of the line a row's Undo or Cancel takes, with the space above it and under it. */
export const UNDO_LINE_H = UNDO_GAP + BUTTON_H + LINE_LEADING_PT

/** The Undo or Cancel of a settled row, which has a line of its own under the row's result. */
export const undoOf = (r: RowBlock): Button | undefined =>
  r.settled === null ? undefined : r.buttons.find(b => b.runsOutAt !== undefined)

/** How far in from its row's text the words of `r`'s result start, and its Undo or Cancel with them. */
export const undoWordsAt = (r: RowBlock): number =>
  r.settled === null ? 0 : resultWordsPt(r.settled.label, r.settled.labelMark)

/** Whether the space of the button that left has begun to shut by `now`. */
export const isUndoShut = (u: UndoLeft, now: number): boolean => u.shutsAt !== null && now >= u.shutsAt

/**
 * The Undo or Cancel that left the row `b`, last drawn as `was`, while it fades out, its space stays and its space
 * shuts. A button whose time ran out before the row's block dropped it has been fading since then. A row that changes
 * form, `isSwapping`, takes the button away with the form it leaves.
 */
export function stepUndoLeft(
  last: UndoLeft | null,
  was: Block | undefined,
  b: Block,
  now: number,
  isSwapping: boolean,
): UndoLeft | null {
  if (b.kind !== 'row' || isOpenRow(b) || undoOf(b) !== undefined || isSwapping) return null
  const isSpaceKept = b.settled?.keepsUndoSpace === true
  if (last !== null) {
    if (last.shutsAt === null) return isSpaceKept ? last : { ...last, shutsAt: Math.max(now, last.fadedAt) }
    return now < last.shutsAt + HEIGHT_SETTLE_MS ? last : null
  }
  if (was?.kind !== 'row') return null
  const button = undoOf(was)
  if (button === undefined) return null
  const goneAt = button.isOut ? now : Math.min(now, button.runsOutAt ?? now)
  const fadedAt = Math.max(now, goneAt + HOLD_MS)

  return {
    button: { ...button, isSpent: true },
    wordsAt: undoWordsAt(was),
    fadedAt,
    shutsAt: isSpaceKept ? null : fadedAt,
  }
}

export const undoLeftTimes = (u: UndoLeft | null): number[] =>
  u === null || u.shutsAt === null ? [] : [u.shutsAt, u.shutsAt + HEIGHT_SETTLE_MS]

/** The key the line of a row's Undo or Cancel is measured under. */
export const undoLineId = (id: string): string => `undo line ${id}`

/** As `heldLineDrop`, for the line of the Undo or Cancel that left, while it shuts. */
export const undoDrop = (id: string, left: UndoLeft | null, now: number, heights: Sizes): number =>
  left !== null && isUndoShut(left, now) ? (heights.get(undoLineId(id)) ?? 0) : 0
