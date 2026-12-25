import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { ANSWER_REACH_PT, CONTROL_REACH_PT, TEXT_PILL_PAD_X_PT } from '../../core/view/layout'
import type { Button } from './blocks'
import type { Paint } from './paint-theme'

/**
 * `el`, which keeps a press on it from the row around it: the row neither tints nor folds. A press stopped here never
 * reaches the look, so this gives it the keys.
 */
export const ownPressEl = (el: Element, p: Paint): Element =>
  el.on_mouse_down('left', (_e, cx) => {
    cx.stop_propagation()
    p.takeKeys(cx)
  })

/** How far a guard reaches past its control: to each side, and above and below. */
type Reach = { left: number; right: number; y: number }

/** `el` as `ownPressEl` makes it, unless what it guards takes no presses, as a closing row's buttons. */
const guardEl = (el: Element, p: Paint, isInert: boolean): Element => (isInert ? el : ownPressEl(el, p))

/**
 * `box` around `el`, keeping presses within `reach` of it from the row. The box takes its reach back as a negative
 * margin, so `el` sits where it would. An inert control keeps its box, so the row draws the same elements as it
 * closes.
 */
const guardBox = (box: Element, el: Element, reach: Reach, p: Paint, isInert: boolean): Element =>
  guardEl(box, p, isInert)
    .pl(reach.left)
    .ml(-reach.left)
    .pr(reach.right)
    .mr(-reach.right)
    .py(reach.y)
    .my(-reach.y)
    .child(el)

/**
 * The reach beside a line of buttons, from `first` to `last`. A text button draws `TEXT_PILL_PAD_X_PT` left of its
 * box and as far short of its right edge, so the guard reaches that much further left and less far right.
 */
const sideReach = (first: Button, last: Button = first) => ({
  left: CONTROL_REACH_PT + (first.emphasis === 'quiet' ? TEXT_PILL_PAD_X_PT : 0),
  right: last.emphasis === 'quiet' ? Math.max(0, CONTROL_REACH_PT - TEXT_PILL_PAD_X_PT) : CONTROL_REACH_PT,
})

/** A button's guard. `isWrapping` says its label may wrap, so the guard narrows to its line with it. */
export const buttonGuardEl = (
  el: Element,
  b: Button,
  p: Paint,
  isInert: boolean,
  isWrapping: boolean,
  reachY = CONTROL_REACH_PT,
) => {
  const box = isWrapping ? h_flex().flex_shrink_1().min_w(0) : h_flex().flex_none()

  return guardBox(box, el, { ...sideReach(b), y: reachY }, p, isInert)
}

/** An answer's guard, which reaches further above and below, to meet the next answer's. */
export const answerGuardEl = (el: Element, b: Button, p: Paint, isInert: boolean, isWrapping: boolean) =>
  buttonGuardEl(el, b, p, isInert, isWrapping, ANSWER_REACH_PT)

/**
 * The guards above and below the follow-ups' group, as strips over its top and bottom edges. Its lines touch, so a
 * guard taller than its button would take clicks from the button above or below it. `at` is where the lines start in
 * their box.
 */
export const edgeGuardEls = (buttons: Button[], p: Paint, isInert: boolean, at = { left: 0, top: 0 }): Element[] => {
  const [first] = buttons
  if (first === undefined) return []
  const { left, right } = sideReach(first, buttons.at(-1))
  const strip = () =>
    guardEl(
      div()
        .absolute()
        .left(at.left - left)
        .right(-right)
        .h(CONTROL_REACH_PT),
      p,
      isInert,
    )

  return [strip().top(at.top - CONTROL_REACH_PT), strip().bottom(-CONTROL_REACH_PT)]
}

/** A text field's guard. */
export const fieldGuardEl = (el: Element, p: Paint, isInert: boolean): Element => {
  const reach = CONTROL_REACH_PT

  return guardBox(v_flex(), el, { left: reach, right: reach, y: reach }, p, isInert)
}
