import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { CARD_TILE_OUTDENT_PT, CARD_TILE_PT } from '../../core/view/layout'
import { FILL_RADIUS, LINE_HEIGHT, MARK_W, cardColorsOf } from './paint-theme'
import type { Theme } from './paint-theme'

const DOT_PX = 6

/** `el` centered over the whole tile. */
export const centeredEl = (el: Element): Element =>
  h_flex().absolute().top(0).left(0).size_full().items_center().justify_center().child(el)

export const dotEl = (color: Color): Element =>
  div()
    .w(DOT_PX)
    .h(DOT_PX)
    .rounded(DOT_PX / 2)
    .bg(color)

/** The mark column of a coordinator, `height` high, with its tile's layers. */
export const tileBoxEl = (height: number, layers: Element[]): Element =>
  h_flex()
    .w(MARK_W)
    .h(height)
    .flex_none()
    .items_center()
    .child(div().relative().ml(-CARD_TILE_OUTDENT_PT).w(CARD_TILE_PT).h(CARD_TILE_PT).children(layers))

export const tileFillEl = (t: Theme): Element =>
  div().absolute().top(0).left(0).size_full().rounded(FILL_RADIUS).bg(cardColorsOf(t).tile)

/** The mark of a coordinator on a line of a list, as All draws its card's: a tile while something waits, else a dot. */
export const coordinatorMarkEl = (tile: 'filled' | 'clear', t: Theme): Element =>
  tileBoxEl(LINE_HEIGHT, [
    tile === 'clear' ? centeredEl(dotEl(t.muted)) : tileFillEl(t).child(centeredEl(dotEl(cardColorsOf(t).tileMark))),
  ])
