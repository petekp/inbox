import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { CONTROL_REACH_PT, TEXT_PILL_PAD_X_PT } from '../../core/view/layout'
import { ENTER_FADE_MS } from '../../core/view/row-motion'
import type { Button } from './blocks'
import { isLockable } from './row-lock'
import type { Paint } from './paint-theme'

/**
 * `el`, which keeps a press on it from the row around it: the row neither tints nor folds. A press stopped here never
 * reaches the look, so this gives it the keys. `begins` runs as the press starts.
 */
export const ownPressEl = (el: Element, p: Paint, begins: () => void = () => {}): Element =>
  el.on_mouse_down('left', (_e, cx) => {
    cx.stop_propagation()
    begins()
    p.takeKeys(cx)
  })

/** How far a guard reaches past its control: to each side, and above and below. */
type Reach = { left: number; right: number; y: number }

/** `el` as `ownPressEl` makes it, unless what it guards takes no presses, as a closing row's buttons. */
const guardEl = (el: Element, p: Paint, isInert: boolean, begins?: () => void): Element =>
  isInert ? el : ownPressEl(el, p, begins)

/**
 * `box` around `el`, keeping presses within `reach` of it from the row. The box takes its reach back as a negative
 * margin, so `el` sits where it would. An inert control keeps its box, so the row draws the same elements as it
 * closes.
 */
const guardBox = (box: Element, el: Element, reach: Reach, p: Paint, isInert: boolean, begins?: () => void): Element =>
  guardEl(box, p, isInert, begins)
    .pl(reach.left)
    .ml(-reach.left)
    .pr(reach.right)
    .mr(-reach.right)
    .py(reach.y)
    .my(-reach.y)
    .child(el)

/**
 * The reach beside a line of buttons that starts with `first`. A text button draws `TEXT_PILL_PAD_X_PT` left of its box,
 * so the guard reaches that much further left.
 */
const sideReach = (first: Button) => ({
  left: CONTROL_REACH_PT + (first.emphasis === 'quiet' ? TEXT_PILL_PAD_X_PT : 0),
  right: CONTROL_REACH_PT,
})

/** How strong a locked button draws. */
const LOCKED_OPACITY = 0.45

/** Names a button's fade for what the button does. The button's own id counts those before it, which come and go. */
function litId({ does }: Button): string {
  if (does.is !== 'press') return `lit ${does.is}`
  const { press } = does
  const on = 'id' in press ? press.id : 'ref' in press ? press.ref : ''
  const picked = 'option' in press ? press.option : 'step' in press ? press.step : ''
  const about = 'thread' in press ? press.thread : 'check' in press ? press.check : picked

  return `lit ${on} ${press.action} ${about}`
}

/**
 * A button's guard. `isWrapping` says its label may wrap, so the guard narrows to its line with it. One that waits for
 * its row to open shows dim, in its own place, then fades to its full color.
 */
export const buttonGuardEl = (
  el: Element,
  b: Button,
  p: Paint,
  isInert: boolean,
  isWrapping: boolean,
  reachY = CONTROL_REACH_PT,
) => {
  const narrowed = isWrapping ? h_flex().flex_shrink_1().min_w(0) : h_flex().flex_none()
  const box = narrowed.when(isLockable(b), e =>
    e
      .id(litId(b))
      .opacity(p.isLocked(b) ? LOCKED_OPACITY : 1)
      .transition('opacity', { duration: ENTER_FADE_MS, easing: 'ease-out' }),
  )

  return guardBox(box, el, { ...sideReach(b), y: reachY }, p, isInert, () => p.pressBegins(b))
}

/**
 * The guards above and below the follow-ups' group, as strips over its top and bottom edges. Its lines touch, so a
 * guard taller than its button would take clicks from the button above or below it.
 */
export const edgeGuardEls = (buttons: Button[], p: Paint, isInert: boolean): Element[] => {
  const [first] = buttons
  if (first === undefined) return []
  const { left, right } = sideReach(first)
  const strip = () => guardEl(div().absolute().left(-left).right(-right).h(CONTROL_REACH_PT), p, isInert)

  return [strip().top(-CONTROL_REACH_PT), strip().bottom(-CONTROL_REACH_PT)]
}

/** A text field's guard. */
export const fieldGuardEl = (el: Element, p: Paint, isInert: boolean): Element => {
  const reach = CONTROL_REACH_PT

  return guardBox(v_flex(), el, { left: reach, right: reach, y: reach }, p, isInert)
}
