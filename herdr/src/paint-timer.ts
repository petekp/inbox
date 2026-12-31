import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { BUTTON_BORDER_PT } from '../../core/view/layout'
import { BUTTON_H, timeLeftFillOf } from './paint-theme'
import type { Theme } from './paint-theme'
import { TIME_LEFT_STEP_MS, timeLeftShare } from './time-left'
import type { TimeLeft } from './time-left'

/** The fill sits inside the button's border. */
const FILL_H = BUTTON_H - 2 * BUTTON_BORDER_PT

/** The key a timed button reports its width under, which its fill's width is a share of. */
export const timedWidthKey = (buttonId: string) => `timed width ${buttonId}`

/**
 * Every draw sets the share of time left its clock leaves a step on, and GPUI glides a later change to `width` over
 * that step, while the look draws each step. So a fill whose element is new, with no earlier width to glide from, still
 * shows its share. A paused fill holds its share with no animation.
 */
function withShare(
  fill: Element,
  widthOf: (share: number) => number | `${number}%`,
  left: TimeLeft,
  runsOutAt: number,
  now: number,
): Element {
  if (left.is === 'paused') return fill.w(widthOf(left.share))
  const step = Math.min(TIME_LEFT_STEP_MS, Math.max(0, runsOutAt - now))

  return fill.w(widthOf(timeLeftShare(runsOutAt, now + step))).transition('width', { duration: step, easing: 'linear' })
}

/**
 * The fill behind a timed button's label. While its time runs it empties, as the Codex tab's Undo does.
 *
 * The fill is a pill of the shape inside the button's border, cut by a rectangle as wide as the share left, so it never
 * draws over the border or outside the button. It relies only on a rectangular clip: GPUI's `overflow_hidden` is not known to clip to rounded corners.
 *
 * `buttonW` is the button's width as last measured. GPUI glides a width in points but sets a percentage at once, so the
 * fill takes a percentage of the button only until the button first measures.
 */
export function timeLeftEl(
  id: string,
  left: TimeLeft,
  runsOutAt: number,
  now: number,
  t: Theme,
  buttonW: number | undefined,
): Element {
  const fillW = buttonW === undefined ? undefined : buttonW - 2 * BUTTON_BORDER_PT
  const pill = div()
    .h(FILL_H)
    .rounded(FILL_H / 2)
    .bg(timeLeftFillOf(t))
  const cut = div()
    .id(`time left ${id}`)
    .absolute()
    .top(0)
    .left(0)
    .h(FILL_H)
    .overflow_hidden()
    .child(fillW === undefined ? pill.w_full() : pill.w(fillW))

  return withShare(cut, share => (fillW === undefined ? `${share * 100}%` : share * fillW), left, runsOutAt, now)
}
