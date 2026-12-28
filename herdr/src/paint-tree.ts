import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { actionLines, answersFitLine } from '../../core/view/action-plan'
import { CONTROL_REACH_PT } from '../../core/view/layout'
import { partPt } from '../../core/view/row-parts'
import type { Button, RowBlock } from './blocks'
import { BUTTON_H, CONTROL_GAP } from './paint-theme'
import { buttonEl, markedKey, markedLabelEls } from './paint-parts'
import { buttonGuardEl } from './paint-guard'
import { lineColor } from './paint-strokes'
import type { Paint, Theme } from './paint-theme'
import type { RowColumns } from './row-columns'

/** The trunk of a row's connector, from `top` to the end of its box or down to `height`. */
export const trunkEl = (
  x: RowColumns,
  top: number,
  height: number | `${number}%` | null,
  t: Theme,
  isSelected: boolean,
): Element => {
  const el = div().absolute().left(x.trunk).top(top).w(1).border_l_1().border_color(connectorColor(t, isSelected))

  return height === null ? el.bottom(0) : el.h(height)
}

/** The arm from the trunk to what it leads to, at the middle of its box or `top` down it. */
const armEl = (x: RowColumns, color: Color, top: number | '50%' = '50%'): Element =>
  div()
    .absolute()
    .left(x.trunk)
    .top(top)
    .w(x.armEnd - x.trunk)
    .h(1)
    .border_t_1()
    .border_color(color)

/** The key a button on a branch reports its size under. */
const answerKey = (buttonId: string) => `answer ${buttonId}`

/** A branch's button's width as last measured, with "(recommended)" whole, or null before it first measures. */
const branchWidthOf = (b: Button, p: Paint): number | null =>
  (b.unmarkedLabel === undefined ? undefined : p.heights.widthOf(markedKey(b))) ??
  p.heights.widthOf(answerKey(b.id)) ??
  null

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
  const { sideBySide } = r
  if (!sideBySide) return false
  const answers = r.buttons.filter(b => sideBySide.optionIds.includes(b.id))
  const widths = answers.flatMap(b => branchWidthOf(b, p) ?? [])

  return answersFitLine(widths, CONTROL_GAP, x.controlsRoom)
}

/**
 * The lines `buttons` take on the connector, as they last measured. The follow-ups start a line of their own when they
 * do not all fit beside the others. Until every button has measured, they share one line, which wraps.
 */
export function branchLines(buttons: Button[], p: Paint, x: RowColumns): Button[][] {
  const ordered = [...buttons.filter(b => !b.isFollowUp), ...buttons.filter(b => b.isFollowUp)]
  const widths = ordered.flatMap(b => branchWidthOf(b, p) ?? [])
  const isMeasured = widths.length === ordered.length
  if (!isMeasured) return ordered.length > 0 ? [ordered] : []
  const followUpsFrom = ordered.filter(b => !b.isFollowUp).length
  const { lines } = actionLines(widths.slice(0, followUpsFrom), widths.slice(followUpsFrom), {
    width: x.controlsRoom,
    gap: CONTROL_GAP,
    separator: 0,
  })

  return lines.map(line => line.flatMap(at => ordered[at] ?? []))
}

/** Where a run of branches sits: the space over its first line and between its lines, and where its trunk runs. */
type BranchPlace = {
  above: number
  between: number
  trunkTop: number
  /** Whether the connector ends at the run's last line. */
  isEnd: boolean
  isSelected: boolean
  isInert: boolean
  /** How far above and below its button a branch keeps presses from the row. */
  reach: number
}

/**
 * Lines of buttons, each on its own branch of the row's connector. A line's box starts at the row's left edge, as the
 * trunk's place does. Each button reports its width, which `isSideBySide` and `branchLines` read. A lone button's label
 * wraps to the line, and side by side each button keeps its whole label, with "(recommended)", since it never wraps. A
 * lone answer's recommended label leaves out "(recommended)" where the whole label would not fit on one line.
 */
export const branchEls = (lines: Button[][], at: BranchPlace, p: Paint, x: RowColumns): Element[] =>
  lines.map((buttons, n) => {
    const { isInert } = at
    const isAlone = buttons.length === 1
    const els = buttons.map(b => {
      const button = buttonEl(b, p, isInert, isAlone, undefined, isAlone ? x.controlsRoom : undefined).on_size_change(
        p.sizeReport(answerKey(b.id), true),
      )

      return buttonGuardEl(button, b, p, isInert, isAlone, at.reach)
    })
    const line = {
      els: [...els, ...markedLabelEls(buttons, p)],
      above: n === 0 ? at.above : at.between,
      trunkTop: n === 0 ? at.trunkTop : 0,
      isLast: at.isEnd && n === lines.length - 1,
      isSelected: at.isSelected,
    }

    return isAlone ? loneBranchEl(line, p, x) : sharedBranchEl(line, p, x)
  })

type BranchLine = { els: Element[]; above: number; trunkTop: number; isLast: boolean; isSelected: boolean }

/** The color of a connector on a row that is selected or not. */
const connectorColor = (t: Theme, isSelected: boolean): Color => lineColor(t, isSelected ? t.selected : t.background)

/**
 * The branch of a button that has its line to itself, with the arm at the button's middle, however many lines its label
 * wraps to. On the connector's last line the trunk runs from the button's top to the arm, and the arm starts on the
 * trunk, so it fills the elbow's corner.
 */
function loneBranchEl({ els, above, trunkTop, isLast, isSelected }: BranchLine, p: Paint, x: RowColumns): Element {
  const { t } = p
  const arm = armEl(x, connectorColor(t, isSelected))

  return h_flex()
    .relative()
    .min_w(0)
    .pt(above)
    .child(
      h_flex()
        .relative()
        .min_w(0)
        .pl(x.controls)
        .children(els)
        .children(isLast ? [arm, trunkEl(x, 0, '50%', t, isSelected)] : [arm]),
    )
    .child(trunkEl(x, trunkTop, isLast ? above - trunkTop : null, t, isSelected))
}

/** The branch of buttons that share a line, each one line high, with the arm at the first line's middle. */
function sharedBranchEl({ els, above, trunkTop, isLast, isSelected }: BranchLine, p: Paint, x: RowColumns): Element {
  const { t } = p
  const middle = above + BUTTON_H / 2

  return h_flex()
    .relative()
    .flex_wrap()
    .gap(CONTROL_GAP)
    .pt(above)
    .pl(x.controls)
    .children(els)
    .child(armEl(x, connectorColor(t, isSelected), middle))
    .child(trunkEl(x, trunkTop, isLast ? middle - trunkTop : null, t, isSelected))
}

/** The reply field `el`, `above` under the part over it, on the connector's last branch, which meets its first line. */
export const fieldBranchEl = (el: Element, above: number, p: Paint, x: RowColumns, isSelected: boolean): Element => {
  const { t } = p
  const middle = above + BUTTON_H / 2

  return div()
    .relative()
    .pt(above)
    .child(el)
    .child(armEl(x, connectorColor(t, isSelected), middle))
    .child(trunkEl(x, 0, middle, t, isSelected))
}

/**
 * A connected row's buttons under its answers or results, on the connector's last branches, one for each line they
 * take. `endGap` is the space under them when they end the row, less under text buttons, as `buttonsEl` says.
 */
export function controlBranchEls(
  actions: Button[],
  above: number,
  endGap: number,
  p: Paint,
  x: RowColumns,
  isInert: boolean,
  isSelected: boolean,
): Element[] {
  const lines = branchLines(actions, p, x)
  const isTextAtEnd = lines.at(-1)?.every(b => b.emphasis === 'quiet') ?? false
  const spaceUnder = isTextAtEnd && endGap > 0 ? endGap - CONTROL_GAP : endGap
  const between = partPt('buttons', 'buttons')
  const place = { above, between, trunkTop: 0, isEnd: true, isSelected, isInert, reach: CONTROL_REACH_PT }

  return branchEls(lines, place, p, x).map((el, n) => (n === lines.length - 1 ? el.mb(spaceUnder) : el))
}
