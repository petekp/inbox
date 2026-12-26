import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { FILL_RADIUS, LINE_HEIGHT, timeLeftFillOf } from './paint-theme'
import type { Theme } from './paint-theme'
import { TIME_LEFT_STEP_MS, timeLeftShare } from './time-left'
import type { TimeLeft } from './time-left'

/** A timed pill's width, fixed so the button keeps its size and place while its time runs and once it is spent. */
export const TIMED_W = 64

/** A timed button's height. It ends a line of text, so it is no taller than that line and covers none of the title above. */
export const TIMED_H = LINE_HEIGHT

/** The width of the border a timed pill draws, as every pill does. Its fill sits inside it. */
const BORDER_PT = 1
export const FILL_W = TIMED_W - 2 * BORDER_PT
const FILL_H = TIMED_H - 2 * BORDER_PT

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
 * The fill behind a timed pill's label. While its time runs it empties, as the Codex tab's Undo does.
 *
 * The fill is a pill of the shape inside the button's border, cut by a rectangle as wide as the share left, so it never
 * draws over the border or outside the button. It relies only on a rectangular clip: GPUI's `overflow_hidden` is not known to clip to rounded corners.
 */
export function timeLeftEl(id: string, left: TimeLeft, runsOutAt: number, now: number, t: Theme): Element {
  const cut = div()
    .id(`time left ${id}`)
    .absolute()
    .top(0)
    .left(0)
    .h(FILL_H)
    .overflow_hidden()
    .child(
      div()
        .w(FILL_W)
        .h(FILL_H)
        .rounded(FILL_H / 2)
        .bg(timeLeftFillOf(t)),
    )

  return withShare(cut, share => share * FILL_W, left, runsOutAt, now)
}

/** The key a quiet timed button reports its width under, which its fill's width is a share of. */
export const quietTimedKey = (buttonId: string) => `quiet timed ${buttonId}`

/**
 * The fill behind a quiet timed button's label: the button's own tinted shape, its label's padding on each side and
 * the corners of every tinted label, emptying toward its start as its time runs. Its width is a share of the button's
 * `buttonW`, its width as last measured. GPUI glides a width in points but sets a percentage at once, so the fill
 * takes a percentage of the button only until the button first measures.
 */
export function quietTimeLeftEl(
  id: string,
  left: TimeLeft,
  runsOutAt: number,
  now: number,
  t: Theme,
  buttonW: number | undefined,
): Element {
  const fill = div()
    .id(`time left ${id}`)
    .absolute()
    .top(0)
    .left(0)
    .h(TIMED_H)
    .rounded(FILL_RADIUS)
    .bg(timeLeftFillOf(t))

  return withShare(fill, share => (buttonW === undefined ? `${share * 100}%` : share * buttonW), left, runsOutAt, now)
}
