import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { DOT } from '../../core/view/rows'
import { FROM } from '../../core/view/scoped-from'
import type { BodyLine } from './blocks'
import { pageArrowEl } from './paint-chevron'
import { ownPressEl } from './paint-guard'
import { FILL_RADIUS, MARK_W, SMALL_GAP, TEXT_PILL_PAD_X, pressedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'

/**
 * The line that names the session an open row came from, `above` under the part above it: "From", the session's name,
 * then its agent and machine. The name and its › go to the session's terminal, and their fill hugs them. A name too
 * long for the line is cut at its end, before its ›, and the agent and machine after it stay whole.
 */
export function fromLineEl(from: NonNullable<BodyLine['from']>, above: number, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { name, origin, press } = from
  const cutEl = (text: string) => div().min_w(0).truncate().child(text)
  const nameEl = (text: string) => {
    if (press === null) return cutEl(text)
    const link = h_flex()
      .id(`from ${press.id}`)
      .min_w(0)
      .items_center()
      .gap(SMALL_GAP)
      .px(TEXT_PILL_PAD_X)
      .mx(-TEXT_PILL_PAD_X)
      .rounded(FILL_RADIUS)
      .accessibility_label(`${press.label}: ${text}`)
      .child(cutEl(text))
      .child(pageArrowEl(t.muted))
      .when(!isInert, l =>
        l
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .active(s => s.bg(pressedFillOf(t)).text_color(t.foreground))
          .on_click((e, cx) => {
            cx.stop_propagation()
            const isSecondClick = e.click_count > 1
            if (!isSecondClick) p.press(press, cx, e.modifiers.alt)
          }),
      )

    return isInert ? link : ownPressEl(link, p)
  }

  return h_flex()
    .min_w(0)
    .items_center()
    .pl(MARK_W)
    .pt(above)
    .text_color(t.muted)
    .child(div().flex_none().mr(SMALL_GAP).child(FROM))
    .children(name === null ? [] : [nameEl(name)])
    .children(origin === null ? [] : [name === null ? cutEl(origin) : div().flex_none().child(`${DOT}${origin}`)])
}
