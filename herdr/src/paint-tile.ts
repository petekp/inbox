import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { CARD_TILE_OUTDENT_PT, CARD_TILE_PT } from '../../core/view/layout'
import type { Mark } from './blocks'
import { markGlyphEl } from './paint-parts'
import { PATH_X } from './paint-strokes'
import { EDGE, FILL_RADIUS, LINE_HEIGHT, MARK_W, cardColorsOf } from './paint-theme'
import type { Theme } from './paint-theme'

const DOT_PX = 6

const LINE_TILE_OUTDENT = CARD_TILE_PT / 2 - (PATH_X - EDGE + 0.5)

/** `el` centered over the whole tile. */
export const centeredEl = (el: Element): Element =>
  h_flex().absolute().top(0).left(0).size_full().items_center().justify_center().child(el)

export const dotEl = (color: Color): Element =>
  div()
    .w(DOT_PX)
    .h(DOT_PX)
    .rounded(DOT_PX / 2)
    .bg(color)

/** The mark column of a coordinator, `height` high, with its tile's layers, the tile `outdent` left of the column. */
export const tileBoxEl = (height: number, layers: Element[], outdent = CARD_TILE_OUTDENT_PT): Element =>
  h_flex()
    .w(MARK_W)
    .h(height)
    .flex_none()
    .items_center()
    .child(div().relative().ml(-outdent).w(CARD_TILE_PT).h(CARD_TILE_PT).children(layers))

export const tileFillEl = (t: Theme): Element =>
  div().absolute().top(0).left(0).size_full().rounded(FILL_RADIUS).bg(cardColorsOf(t).tile)

/**
 * The mark of a coordinator on a line of a list, in a tile over the middle of the column its connector runs down. The
 * tile has its card's fill or outline, on which a mark's own color reads.
 */
export function coordinatorMarkEl(mark: Mark | null, tile: 'filled' | 'clear', t: Theme): Element {
  const layer = div().absolute().top(0).left(0).size_full().rounded(FILL_RADIUS)
  const back = tile === 'filled' ? layer.bg(cardColorsOf(t).fill) : layer.border_1().border_color(t.border)

  return tileBoxEl(LINE_HEIGHT, [back, centeredEl(markGlyphEl(mark, t))], LINE_TILE_OUTDENT)
}
