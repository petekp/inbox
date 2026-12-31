import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { OPENED_MARK } from '../../core/view/marks'
import { RUNNING_PULSE_MS } from '../../core/view/timing'
import { TERMINAL_ARROW, terminalArrowEl } from './paint-chevron'
import { FILL_PAD } from './paint-frame'
import { FILL_RADIUS, INSET, LINE_HEIGHT, SMALL_GAP, hoverFillOf, pressedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'
import type { PrNumber } from './pr-number'

/** The arrow after a number, in a box as wide as the check that takes its place, so the number holds still. */
const openMarkEl = (opening: PrNumber['opening'], p: Paint): Element =>
  h_flex()
    .flex_none()
    .w(TERMINAL_ARROW)
    .h(LINE_HEIGHT)
    .items_center()
    .justify_center()
    .when(opening === 'opening', e => e.loop('opacity', { from: 1, to: 0.3, period: RUNNING_PULSE_MS }))
    .child(opening === 'opened' ? div().flex_none().child(OPENED_MARK) : terminalArrowEl(p.t.muted))

/** A PR's number, which opens the PR. Its fill reaches past its text, and the text stays where it would be with none. */
function numberEl({ text, title, opening, open }: PrNumber, p: Paint, isInert: boolean): Element {
  const { t } = p
  const el = h_flex()
    .id(`number ${open?.id ?? text}`)
    .flex_none()
    .h(LINE_HEIGHT)
    .items_center()
    .gap(SMALL_GAP)
    .px(FILL_PAD)
    .mx(-FILL_PAD)
    .rounded(FILL_RADIUS)
    .text_color(t.muted)
    .tooltip(title)
    .child(text)
  if (open === null) return el
  const named = el.accessibility_label(`Open ${text}`).child(openMarkEl(opening, p))
  if (isInert || open.isOut) return named

  return named
    .hover(s => s.text_color(t.foreground).bg(hoverFillOf(t)))
    .active(s => s.text_color(t.foreground).bg(pressedFillOf(t)))
    .on_click((e, cx) => {
      cx.stop_propagation()
      if (p.takesClick(e, null)) p.press(open, cx, e.modifiers.alt)
    })
}

/** The numbers at the right end of a Status line. One never wraps, and several wrap in the room their label leaves. */
export const numbersEl = (numbers: readonly PrNumber[], p: Paint, isInert: boolean): Element =>
  h_flex()
    .items_start()
    .ml(INSET)
    .when(numbers.length === 1, e => e.flex_none())
    .when(numbers.length > 1, e =>
      e
        .flex_1()
        .flex_wrap()
        .justify_end()
        .gap_x(2 * FILL_PAD),
    )
    .children(numbers.map(n => numberEl(n, p, isInert)))
