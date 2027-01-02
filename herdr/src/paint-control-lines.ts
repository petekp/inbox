import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { LIST_GAP_PT } from '../../core/view/layout'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import type { BodyLine, Button } from './blocks'
import { buttonWidthKey } from './button-widths'
import { moreId } from './control-lines'
import { terminalArrowEl } from './paint-chevron'
import { FILL_PAD } from './paint-frame'
import { buttonGuardEl } from './paint-guard'
import { buttonsEl, lineEndButtonEls, waitingOf } from './paint-parts'
import {
  BUTTON_H,
  CONTROL_GAP,
  FILL_RADIUS,
  SMALL_GAP,
  hoverFillOf,
  pressedFillOf,
  selectedFillOf,
} from './paint-theme'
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
    .ml(-FILL_PAD)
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

/**
 * Whether "Something else", `more`, and the button at the line's end, `end`, fit beside `pills` on one line `room` wide, as
 * the buttons last measured, or null until all have. "Show less" takes the width of "Something else", so a press on it
 * moves neither.
 */
function fitsBeside(pills: readonly Button[], more: Button, end: Button, p: Paint, room: number): boolean | null {
  const longest = buttonWidthKey({ ...more, label: CONTROLS_COPY.more })
  const moreWidth = p.heights.widthOf(longest) ?? p.heights.widthOf(buttonWidthKey(more))
  const widths = [moreWidth, ...[...pills, end].map(b => p.heights.widthOf(buttonWidthKey(b)))]
  const isAnyWrapped = pills.some(b => (p.heights.get(buttonWidthKey(b)) ?? 0) > BUTTON_H + 1)
  const known = widths.flatMap(w => w ?? [])
  if (known.length < widths.length) return null

  return !isAnyWrapped && known.reduce((sum, w) => sum + w, CONTROL_GAP * (known.length - 1)) <= room
}

/** Where a line of row `rowId`'s buttons goes: `left` from the row's edge, `above` under the part above, on `width`. */
type LinePlace = { rowId: string; left: number; above: number; width: number; endGap: number | undefined }

/** The buttons of a line `l` of row `rowId`, and whether "Something else" and the button at its end take a line under the filled ones. */
function placedOn(l: BodyLine, buttons: readonly Button[], { rowId, left, width }: LinePlace, p: Paint) {
  const onLine = (l.optionIds ?? []).flatMap(id => buttons.find(b => b.id === id) ?? [])
  const end = buttons.find(b => b.id === l.endId)
  const more = onLine.find(b => b.id === moreId(rowId))
  const pills = onLine.filter(b => b !== more)
  const isMoreUnder =
    end !== undefined &&
    more !== undefined &&
    pills.length > 0 &&
    fitsBeside(pills, more, end, p, width - left) === false

  return { onLine, end, more, pills, isMoreUnder }
}

/** How much more space body line `l` takes under it when it ends the row, with the `endGap` of `place`, than when a line follows it. */
export function endSpaceOf(l: BodyLine, buttons: readonly Button[], place: LinePlace, p: Paint): number {
  if (l.optionIds === undefined || place.endGap === undefined) return 0
  const { onLine, isMoreUnder } = placedOn(l, buttons, place, p)
  const endsInPill = l.part === 'answerLine' || (!isMoreUnder && onLine.some(b => b.emphasis !== 'quiet'))

  return endsInPill ? place.endGap : place.endGap - CONTROL_GAP
}

/**
 * A body line that draws buttons of its row: an answer on a line of its own, or a line of buttons, which wraps, with
 * the button of `endId` at the right end of its first line. When "Something else" and that button do not both fit beside
 * the filled ones, the two take the next line together.
 */
export function controlLineEl(
  l: BodyLine,
  buttons: readonly Button[],
  place: LinePlace,
  p: Paint,
  isInert: boolean,
): Element {
  const { left, above, width, endGap } = place
  const { onLine, end, more, pills, isMoreUnder } = placedOn(l, buttons, place, p)
  if (l.part === 'answerLine')
    return h_flex()
      .pl(left)
      .pt(above)
      .mb(endGap ?? 0)
      .children(onLine.map(b => answerEl(b, p, isInert)))
  const endKey = end && buttonWidthKey(end)
  const endRoom = endKey === undefined ? 0 : (p.heights.widthOf(endKey) ?? 0) + CONTROL_GAP
  const lineOf = (on: Button[], gap: number) => buttonsEl(on, p, left, isInert, gap, undefined, width - endRoom, endGap)
  if (end === undefined || endKey === undefined) return lineOf(onLine, above)
  const endTrimOf = (on: Button[]) =>
    endGap === undefined || on.some(b => b.emphasis !== 'quiet') ? 0 : endGap - CONTROL_GAP
  const endEl = (on: Button[]) => div().flex_none().mb(endTrimOf(on)).on_size_change(p.sizeReport(endKey, true))
  const withEnd = (on: Button[], gap: number) =>
    h_flex()
      .items_start()
      .gap(CONTROL_GAP)
      .pt(gap)
      .child(lineOf(on, 0).flex_1().min_w(0))
      .child(
        endEl(on).children(
          lineEndButtonEls([end], p, isInert, FILL_PAD).map(el => buttonGuardEl(el, end, p, isInert, false)),
        ),
      )
  if (!isMoreUnder || more === undefined) return withEnd(onLine, above)

  return v_flex()
    .child(buttonsEl(pills, p, left, isInert, above, undefined, width))
    .child(withEnd([more], CONTROL_GAP))
}
