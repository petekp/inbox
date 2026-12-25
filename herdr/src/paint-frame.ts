import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { CARD_FRAME_PAD_PT, SPACE_UNIT } from '../../core/view/layout'
import type { Block } from './blocks'
import { EDGE, FILL_INSET, INSET, SMALL_GAP, mixInto } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** The share of the text color a card's fill mixes into the background, so its frame holds a surface of its own. */
const FILL_SHARE = 0.03
const FRAME_RADIUS = 2 * SPACE_UNIT
/** How far an end of the frame runs on past its box, which clips it, so its round corners keep their radius. */
const CLIPPED = 2 * FRAME_RADIUS

const fillOf = (t: Theme) => mixInto(t.foreground, t.background, FILL_SHARE)

/** Whether `b` starts a framed card: the header at the top of its frame. */
const isFrameTop = (b: Block): boolean => b.card?.isFramed === true && b.card.id === b.id

/** How far in from the panel's edges the fill of a row or of a card's header sits, and from the top of its box. */
export function fillInsetsOf(b: Block, p: Pick<Paint, 'step'>): { left: number; right: number; top: number } {
  const depth = 'depth' in b ? b.depth : 0
  if (!b.card || (depth === 0 && !b.card.isFramed)) return { left: FILL_INSET, right: FILL_INSET, top: 0 }

  return {
    left: EDGE + depth * p.step - SMALL_GAP,
    right: b.card.isFramed ? INSET : FILL_INSET,
    top: isFrameTop(b) ? CARD_FRAME_PAD_PT : 0,
  }
}

/**
 * The part of its card's frame that runs behind `b`: behind its content the top, a stretch of the sides or the bottom,
 * and behind the space above it a stretch of the sides. The parts meet, so they draw as one box while the blocks
 * between them open, close and move.
 */
export function frameEls(b: Block, part: 'space' | 'content', key: string, p: Paint): Element[] {
  const isTop = isFrameTop(b)
  if (!b.card?.isFramed || (part === 'space' && isTop)) return []
  const isEnd = part === 'content' && b.kind === 'cardEnd'
  const el = div()
    .id(`frame ${part} ${key}`)
    .absolute()
    .left(FILL_INSET)
    .right(FILL_INSET)
    .top(isEnd ? -CLIPPED : 0)
    .bottom(isTop ? -CLIPPED : 0)
    .bg(fillOf(p.t))
    .border_color(p.t.border)

  return [isTop || isEnd ? el.border_1().rounded(FRAME_RADIUS) : el.border_l_1().border_r_1()]
}
