import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { LIST_GAP_PT } from '../../core/view/layout'
import type { BodyLine, Button } from './blocks'
import { buttonWidthKey } from './button-widths'
import { terminalArrowEl } from './paint-chevron'
import { FILL_PAD } from './paint-frame'
import { buttonGuardEl } from './paint-guard'
import { buttonsEl, lineEndButtonEls, waitingOf } from './paint-parts'
import { CONTROL_GAP, FILL_RADIUS, SMALL_GAP, hoverFillOf, pressedFillOf, selectedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'

/** How far the fill of an answer's line reaches over and under it: to the middle of the gap between two of them. */
const LINE_REACH = LIST_GAP_PT / 2

/** An answer on a line of its own, as plain text. The whole line takes the press. */
function answerEl(b: Button, p: Paint, isInert: boolean): Element {
  const { t } = p
  const color = b.isOut ? waitingOf(t, selectedFillOf(t), false) : t.foreground
  const takesPress = !isInert && !b.isOut
  const line = h_flex()
    .id(`button ${b.id}`)
    .flex_1()
    .min_w(0)
    .gap(SMALL_GAP)
    .px(FILL_PAD)
    .mx(-FILL_PAD)
    .py(LINE_REACH)
    .my(-LINE_REACH)
    .rounded(FILL_RADIUS)
    .text_color(color)
    .accessibility_label(b.label)
    .child(div().min_w(0).whitespace_normal().child(b.label))
    .when(b.isOpening === true, e => e.child(terminalArrowEl(color)))
    .when(takesPress && !p.isLocked(b), e => e.hover(s => s.bg(hoverFillOf(t))).active(s => s.bg(pressedFillOf(t))))
    .when(takesPress, e =>
      e.on_click((event, cx) => {
        cx.stop_propagation()
        if (p.takesPress(event, b)) p.press(b, cx, event.modifiers.alt)
      }),
    )

  return buttonGuardEl(line, b, p, isInert, true, LINE_REACH).flex_1()
}

/** Where a line of a row's buttons goes: `left` from the row's edge, `above` under the part above, on `width`. */
type LinePlace = { left: number; above: number; width: number; endGap: number | undefined }

/**
 * A body line that draws buttons of its row: an answer on a line of its own, or a line of buttons, which wraps, with
 * the button of `endId` at the right end of its first line.
 */
export function controlLineEl(
  l: BodyLine,
  buttons: readonly Button[],
  { left, above, width, endGap }: LinePlace,
  p: Paint,
  isInert: boolean,
): Element {
  const onLine = (l.optionIds ?? []).flatMap(id => buttons.find(b => b.id === id) ?? [])
  if (l.part === 'answerLine')
    return h_flex()
      .pl(left)
      .pt(above)
      .mb(endGap ?? 0)
      .children(onLine.map(b => answerEl(b, p, isInert)))
  const end = buttons.find(b => b.id === l.endId)
  const endKey = end && buttonWidthKey(end)
  const endRoom = endKey === undefined ? 0 : (p.heights.widthOf(endKey) ?? 0) + CONTROL_GAP
  const lineUnder = (gap: number) => buttonsEl(onLine, p, left, isInert, gap, undefined, width - endRoom, endGap)
  if (end === undefined || endKey === undefined) return lineUnder(above)
  const endEl = div().flex_none().on_size_change(p.sizeReport(endKey, true))

  return h_flex()
    .items_start()
    .gap(CONTROL_GAP)
    .pt(above)
    .child(lineUnder(0).flex_1().min_w(0))
    .child(
      endEl.children(
        lineEndButtonEls([end], p, isInert, FILL_PAD).map(el => buttonGuardEl(el, end, p, isInert, false)),
      ),
    )
}
