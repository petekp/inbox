import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { ENTER_FADE_MS, LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import type { Tone } from './blocks'
import { boxOpensAt, fadeEl } from './paint-parts'
import { SMALL_GAP, colorOf } from './paint-theme'
import type { Paint } from './paint-theme'
import type { Counted } from './tab-counts'

/**
 * The count of a tab or of the way back, in `tone`, in a box whose width springs, so what follows it never moves in one draw. A count that comes fades in
 * once its box has nearly opened, and a count that goes fades out before its box shuts, as a block's space does.
 */
export function countEl(tab: Counted, tone: Tone, p: Paint): Element {
  const key = `count ${tab.id}`
  const width = p.heights.widthOf(key)
  const boxWidth = { rest: undefined, opening: width ?? 0, fading: width ?? 0, closing: 0 }[tab.count]
  const isShown = tab.count === 'rest' || (tab.count === 'opening' && width !== undefined)
  const startsAt =
    tab.count === 'opening' ? boxOpensAt(p, `count box ${tab.id}`, boxWidth, enterDelayMs(width ?? 0)) : p.now
  const glide = { duration: isShown ? ENTER_FADE_MS : LEAVE_FADE_MS, startsAt }
  const text = div()
    .id(key)
    .font_normal()
    .text_color(colorOf(p.t, tone))
    .child(tab.badge ?? '')

  return h_flex()
    .id(`count box ${tab.id}`)
    .flex_none()
    .overflow_hidden()
    .spring('width', HEIGHT_SPRING)
    .when(boxWidth !== undefined, e => e.w(boxWidth ?? 0))
    .child(
      div()
        .flex_none()
        .pl(SMALL_GAP)
        .on_size_change(p.sizeReport(key, true))
        .child(fadeEl(text, key, isShown ? 1 : 0, glide, p)),
    )
}
