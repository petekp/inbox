import {
  CARD_BORDER_PT,
  CARD_COORDINATOR_GAP_PT,
  CARD_GAP_PT,
  CARD_PAD_TOP_PT,
  QUIET_COORDINATORS_GAP_PT,
  ROW_PAD_PT,
} from '../../core/view/layout'
import type { Block, RowBlock } from './blocks'
import {
  BANNER_GAP,
  CHILD_GAP,
  CONTROL_GAP,
  HEAD_GAP,
  INSIDE_GAP,
  ITEM_GAP,
  LINK_PAD,
  LIST_GAP,
  LIST_MARGIN,
  SECTION_GAP,
} from './paint-theme'
import { isCardStart } from './paint-frame'

/** A group's Closed fold, which ends its list. */
const isClosedFold = (b: Block): boolean => b.kind === 'fold' && 'closedFold' in b.change

/** A PR's head in its dismissed form, which draws its title, its outcome and Undo. */
const isSettledPr = (b: Block): boolean => b.kind === 'row' && b.settled !== null && b.id.startsWith('pr:')

/** A milestone on the goal's path, whose mark the path's line runs into. */
const isMilestone = (b: Block): boolean => 'path' in b && b.path?.is === 'milestone'

/**
 * The padding a block keeps inside its own box, above and below. It counts toward the space. A Closed fold pads
 * `LIST_MARGIN`, so its label sits that far under the last row's box while the two boxes meet. A dismissed PR pads
 * nothing, so it is no taller than the open PR it replaces and Undo shows whole while the box moves. A milestone pads nothing.
 * A session's label pads `LINK_PAD`, the edge its fill keeps around its text. A header on All pads the same above and
 * below, inside the line of its card's frame. One inside another's card pads as a row does, on one line or two, so its
 * name keeps its place in its box when it changes between them.
 */
export function padOf(b: Block): number {
  if (isClosedFold(b)) return LIST_MARGIN
  if (isSettledPr(b) || isMilestone(b)) return 0
  if (b.kind === 'heading' && b.opens !== undefined) return LINK_PAD
  if (b.kind === 'card') return b.isInside ? ROW_PAD_PT : CARD_PAD_TOP_PT - CARD_BORDER_PT

  return PADDED_KINDS.has(b.kind) ? ROW_PAD_PT : 0
}

const PADDED_KINDS: ReadonlySet<Block['kind']> = new Set(['row', 'fold', 'more', 'cardMore'])

/** From a block's top to its first line's, where its connectors meet its mark. */
export const firstLineAt = (b: Block): number => padOf(b) + (isCardStart(b) ? CARD_BORDER_PT : 0)

/** From a group's title, or the last line of its list, to the text of the next block: a row's padding past its box. */
const LIST_MARGIN_TO_TEXT = LIST_MARGIN + ROW_PAD_PT

/** A group's title, or a caption over a list, as "Other PRs". A label over a part, as the goal's, is not one. */
const isTitle = (b: Block): boolean => (b.kind === 'heading' && !b.isLabel) || b.kind === 'caption'

/** A row that draws only its title line, with no box showing. */
const isOneLineRow = (r: RowBlock): boolean =>
  !r.isSelected && r.body.length === 0 && r.settled === null && r.feedback === null && r.heldLine === undefined

/** A line of a list with nothing under it, as a subject's child, a closed row, a note or a fold. */
function isOneLine(b: Block): boolean {
  if (b.kind === 'status') return b.under.length === 0 && !b.was && b.buttons.length === 0
  if (b.kind === 'row') return isOneLineRow(b)

  return b.kind === 'note' || b.kind === 'fold' || b.kind === 'more'
}

const depthOf = (b: Block): number => ('depth' in b ? b.depth : 0)

/**
 * The space between two items of a list. One-liners stay close. An item with more than one line stands apart, less
 * far from its siblings under one parent than from the next top-level item.
 */
function itemGap(prev: Block, b: Block): number {
  if (isOneLine(prev) && isOneLine(b)) return LIST_GAP

  return depthOf(b) > 0 ? CHILD_GAP : ITEM_GAP
}

/** The space the eye sees between one block's last line and the next block's first. */
function gapBetween(prev: Block, b: Block): number {
  if ('gapAbove' in b && b.gapAbove !== undefined) return b.gapAbove
  if (isMilestone(prev)) return isMilestone(b) ? LIST_GAP : HEAD_GAP
  if (isTitle(prev) || isClosedFold(b)) return LIST_MARGIN_TO_TEXT
  const isLabelled = prev.kind === 'heading' || (prev.kind === 'rule' && prev.text !== null)
  if (isLabelled) return HEAD_GAP
  if (prev.kind === 'rule' || b.kind === 'rule') return SECTION_GAP / 2
  if (prev.kind === 'note' && prev.isHead && b.kind === 'note' && b.isHead) return INSIDE_GAP
  if (prev.kind === 'line' && b.kind === 'line') return CONTROL_GAP
  if (prev.kind === 'banner' && b.kind === 'banner') return BANNER_GAP
  if (prev.kind === 'line' || prev.kind === 'banner' || b.kind === 'heading') return SECTION_GAP

  return itemGap(prev, b)
}

/** The space above `b` after `prev`, both in one card. */
function gapInCard(prev: Block, b: Block): number {
  if (b.kind !== 'card') return 0
  if (!b.isOneLine) return CARD_COORDINATOR_GAP_PT

  return prev.kind === 'card' ? 0 : QUIET_COORDINATORS_GAP_PT
}

/** The space above `b`, after `prev`: `section`, the space a gap block opened, or else the space between the two. */
function aboveOf(prev: Block | null, b: Block, section: number | null): number {
  if (prev === null) return 0
  if (b.card !== undefined && prev.card?.id === b.card.id) return gapInCard(prev, b)
  if (b.card !== undefined && prev.card !== undefined) return CARD_GAP_PT
  const gap = section ?? gapBetween(prev, b)

  return Math.max(0, gap - padOf(prev) - (b.card?.isFramed ? 0 : firstLineAt(b)))
}

/** A drawn block and the space above it. */
export type Space = { block: Block; above: number }

/**
 * Each drawn block with the space above it, from the last block above it that is not shut. A gap block draws nothing
 * and opens a section's space above the next block, or a milestone step's smaller space. A shut block, one that enters
 * or leaves at no height, has no space, and a shut gap opens none, so the space a gap held closes in the same glide as the
 * rows beside it instead of waiting for the gap to leave the list. `formOf` gives the form a block's spaces are measured
 * from, so a block whose content box keeps its former form's height keeps that form's spaces too, and both start to
 * glide in the same draw.
 */
export function spacesOf(
  blocks: Block[],
  isShut: (b: Block) => boolean,
  formOf: (b: Block) => Block = b => b,
): Space[] {
  const out: Space[] = []
  let prev: Block | null = null
  let section: number | null = null
  for (const b of blocks) {
    if (b.kind === 'gap') {
      if (isShut(b)) continue
      section = prev === null ? null : b.isMilestoneStep ? ITEM_GAP : SECTION_GAP
      continue
    }
    if (isShut(b)) {
      out.push({ block: b, above: 0 })
      continue
    }
    const form = formOf(b)
    out.push({ block: b, above: aboveOf(prev, form, section) })
    prev = form
    section = null
  }

  return out
}
