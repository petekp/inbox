import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { answersFitLine } from '../../core/view/action-plan'
import type { Button, RowBlock } from './blocks'
import { CONTROL_GAP } from './paint-theme'
import { buttonEl, markedKey, markedLabelEls } from './paint-parts'
import { answerGuardEl } from './paint-guard'
import { lineColor } from './paint-strokes'
import type { Paint, Theme } from './paint-theme'
import type { RowColumns } from './row-columns'

/** The trunk of a row's answers, from `top` to the end of its box or down to `height`. */
export const trunkEl = (
  x: RowColumns,
  top: number,
  height: number | `${number}%` | null,
  t: Theme,
  isSelected: boolean,
): Element => {
  const el = div()
    .absolute()
    .left(x.trunk)
    .top(top)
    .w(1)
    .border_l_1()
    .border_color(lineColor(t, isSelected ? t.selected : t.background))

  return height === null ? el.bottom(0) : el.h(height)
}

/** The arm from the trunk to an answer, at the middle of its box. */
const armEl = (x: RowColumns, color: Color): Element =>
  div()
    .absolute()
    .left(x.trunk)
    .top('50%')
    .w(x.armEnd - x.trunk)
    .h(1)
    .border_t_1()
    .border_color(color)

/** The key an answer's button reports its size under. */
const answerKey = (buttonId: string) => `answer ${buttonId}`

/**
 * Whether a row's answers draw side by side: when its block offers that form and the answers' buttons, as last
 * measured, fit the row's answers column. Before a button first measures, its row draws them side by side if those that
 * measured fit, so the common case of short answers draws in its final form at once, and answers added to ones that
 * did not fit, as "All N options" adds them, draw stacked at once. A recommended answer counts its whole label's
 * width, so answers side by side always show "(recommended)", even before that width has measured.
 */
export function isSideBySide(
  r: RowBlock,
  p: Paint,
  x: RowColumns,
): r is RowBlock & { sideBySide: NonNullable<RowBlock['sideBySide']> } {
  if (!r.sideBySide) return false
  const widths = r.sideBySide.optionIds.flatMap(id => {
    const b = r.buttons.find(x => x.id === id)
    const marked = b?.unmarkedLabel === undefined ? undefined : p.heights.widthOf(markedKey(b))

    return marked ?? p.heights.widthOf(answerKey(id)) ?? []
  })

  return answersFitLine(widths, CONTROL_GAP, x.controlsRoom)
}

/**
 * An answer's button, or several answers' side by side, with the arm at the buttons' middle, however many lines a
 * label wraps to. The box starts at the line's left edge, as the trunk's place does. On the last answer the trunk runs
 * on from the button's top to the arm, and the arm starts on the trunk, so it fills the elbow's corner. Each button
 * reports its width, which `isSideBySide` reads. A lone answer's label wraps to the line, and side by side each button
 * keeps its whole label, with "(recommended)", since it never wraps. A lone answer's recommended label leaves out
 * "(recommended)" where the whole label would not fit the answers column on one line.
 */
export const answersEl = (
  answers: Button[],
  p: Paint,
  x: RowColumns,
  isInert: boolean,
  isLast: boolean,
  isSelected: boolean,
): Element => {
  const { t } = p
  const arm = armEl(x, lineColor(t, isSelected ? t.selected : t.background))
  const isAlone = answers.length === 1
  const buttons = answers.map(b => {
    const button = buttonEl(b, p, isInert, isAlone, undefined, isAlone ? x.controlsRoom : undefined).on_size_change(
      p.sizeReport(answerKey(b.id), true),
    )

    return answerGuardEl(button, b, p, isInert, isAlone)
  })

  return h_flex()
    .relative()
    .min_w(0)
    .pl(x.controls)
    .child(isAlone ? buttons[0]! : h_flex().flex_wrap().gap(CONTROL_GAP).children(buttons))
    .children(markedLabelEls(answers, p))
    .children(isLast ? [arm, trunkEl(x, 0, '50%', t, isSelected)] : [arm])
}
