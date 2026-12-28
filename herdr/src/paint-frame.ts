import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { CARD_BORDER_PT, CARD_RADIUS_PT } from '../../core/view/layout'
import type { Block } from './blocks'
import { CARD_EDGE, FILL_INSET, FILL_RADIUS, flatten, mixInto, tint } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** The share of the text color a card's fill mixes into the background, so its frame holds a surface of its own. */
const FILL_SHARE = 0.03

const surfaceOf = (t: Theme) => mixInto(t.foreground, t.background, FILL_SHARE)

/** The note's surface, behind its content. It fills the content's box, so it opens and shuts as the box springs. */
export const sinceSurfaceEl = (id: string, p: Paint): Element =>
  div().id(id).absolute().inset_0().rounded(FILL_RADIUS).bg(surfaceOf(p.t))

/** Whether `b` is the first block in a card on All. */
export const isCardStart = (b: Block): boolean => b.cardId === b.id

/** Whether the page is All, where every block stands on the two columns of the cards. */
export const isOnCards = (p: Pick<Paint, 'edge'>): boolean => p.edge === CARD_EDGE

/** How strong a hover on All is beside the fill of a selected row. */
const CARD_HOVER_SHARE = 0.5

/** The fill of a row under the pointer. On All it is fainter than a selected row's, so a row beside the open one never reads as open. */
export const hoverOf = ({ t, edge }: Pick<Paint, 't' | 'edge'>) =>
  isOnCards({ edge }) ? tint(flatten(t.selected, t.background), CARD_HOVER_SHARE) : t.hover

/** Where the fill of a row or header sits, in from the panel's edges and from the top of its box, and its corner. */
type Fill = { left: number; right: number; top: number; radius: number }

/**
 * The fill of `b`. In a card it reaches the frame's line on both sides, with square corners, which the frame's ends
 * (`frameEndEls`) round. On All, a block outside a frame has nothing to round them, so its fill has the frame's corner.
 */
export function fillOf(b: Block, p: Pick<Paint, 'edge'>): Fill {
  if (!isOnCards(p)) return { left: FILL_INSET, right: FILL_INSET, top: 0, radius: FILL_RADIUS }
  const inset = FILL_INSET + CARD_BORDER_PT

  return {
    left: inset,
    right: inset,
    top: isCardStart(b) ? CARD_BORDER_PT : 0,
    radius: b.cardId !== undefined ? 0 : CARD_RADIUS_PT - CARD_BORDER_PT,
  }
}

/** From the edge of `b`'s fill to its text, which sits on the page's edge. */
export const fillPadOf = (b: Block, p: Pick<Paint, 'edge'>): number => p.edge - fillOf(b, p).left

/**
 * The part of its card's surface and sides that runs behind `b`: behind its content, or behind the space above it. The
 * parts meet, so they draw as one box while the blocks between them open, close and move.
 */
export function frameEls(b: Block, part: 'space' | 'content', key: string, p: Paint): Element[] {
  if (b.cardId === undefined || (part === 'space' && isCardStart(b))) return []

  return [
    div()
      .id(`frame ${part} ${key}`)
      .absolute()
      .left(FILL_INSET)
      .right(FILL_INSET)
      .top(0)
      .bottom(0)
      .bg(surfaceOf(p.t))
      .border_l_1()
      .border_r_1()
      .border_color(flatten(p.t.border, surfaceOf(p.t))),
  ]
}

/** How far an end of the frame runs on past the box that clips it, so the corners at its other end stay out of sight. */
const CLIPPED = 2 * CARD_RADIUS_PT

/**
 * The top of a card's frame, over its first row, or the bottom, over the end of its last row: the line with its round
 * corners, and the panel's background over the square corners outside them. It draws over whichever row is last, so the
 * corners stay whole while a last row opens, closes or goes.
 */
export function frameEndEls(b: Block, key: string, p: Paint): Element[] {
  const isTop = isCardStart(b)
  if (b.cardId === undefined || !(isTop || b.kind === 'cardEnd')) return []
  const { t } = p
  const end = (reach: number) =>
    div()
      .absolute()
      .left(FILL_INSET - reach)
      .right(FILL_INSET - reach)
      .top(isTop ? -reach : -CLIPPED)
      .bottom(isTop ? -CLIPPED : -reach)
      .rounded(CARD_RADIUS_PT + reach)
  const box = div().id(`frame end ${key}`).absolute().left(0).right(0).h(CARD_RADIUS_PT).overflow_hidden()

  return [
    (isTop ? box.top(0) : box.bottom(0)).child(end(FILL_INSET).border(FILL_INSET).border_color(t.background)).child(
      end(0)
        .border(CARD_BORDER_PT)
        .border_color(flatten(t.border, surfaceOf(t))),
    ),
  ]
}
