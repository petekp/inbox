import { div } from 'gpui-kit'
import type { ClickEvent, Context, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import type { PointsEvent } from '../../core/view/ui-controller-types'
import type { Button } from './blocks'
import { PILL_H } from './points-layout'
import { TEXT, mixInto } from './paint-theme'
import type { Theme } from './paint-theme'

export type Color = Theme[keyof Theme]

type Press = (e: ClickEvent, cx: Context) => void

/** What a press in the window of points does. */
export type PointsActs = {
  /** `turns` names what the press turns in place, so quick clicks turn it each time, or is null. */
  on: (events: PointsEvent[], turns?: string | null) => Press
  press: (button: Button) => Press
}

/** Text or a filled shape on `paper`, in `ink`. */
export type Ink = { ink: Color; paper: Color }

/** How far a control that can do nothing now fades back. */
const OUT_OPACITY = 0.35
const FAINT = { edge: 0.3, hover: 0.1, active: 0.18 }

type Pill = {
  id: string
  label: string
  tip?: string
  isFilled?: boolean
  isPlain?: boolean
  isOn?: boolean
  /** The most it takes. A longer label is cut, and it gives way to what is beside it. */
  maxW?: number
  press: Press | null
}

/** A button of the window: filled, outlined, or with `isPlain` its label alone. `isOn` says that what it opens is open. */
export function pillEl(
  { id, label, tip, isFilled = false, isPlain = false, isOn = false, maxW, press }: Pill,
  { ink, paper }: Ink,
): Element {
  const fillAt = (share: number) => (isFilled ? mixInto(ink, paper, 1 - share) : mixInto(ink, paper, share))
  const el = h_flex()
    .id(id)
    .flex_none()
    .h(PILL_H)
    .px(isPlain ? 12 : 15)
    .items_center()
    .justify_center()
    .rounded_full()
    .border_1()
    .border_color(isFilled ? ink : isPlain ? paper : mixInto(ink, paper, FAINT.edge))
    .when(isFilled, e => e.bg(ink))
    .when(isOn, e => e.bg(fillAt(FAINT.hover)))
    .text_color(isFilled ? paper : ink)
    .text_size(TEXT)
    .font_weight(500)
    .whitespace_nowrap()
    .accessibility_label(label)
    .when(tip !== undefined, e => e.tooltip(tip ?? ''))
    .when(maxW === undefined, e => e.child(label))
    .when(maxW !== undefined, e =>
      e
        .flex_shrink_1()
        .min_w(0)
        .max_w(maxW ?? 0)
        .child(div().min_w(0).truncate().child(label)),
    )
  if (press === null) return el.opacity(OUT_OPACITY).disabled(true)

  return el
    .hover(s => s.bg(fillAt(FAINT.hover)))
    .active(s => s.bg(fillAt(FAINT.active)))
    .on_click(press)
}

/** A small round mark on a point's thumb: its answer, or that the agent changed it since. */
export function badgeEl(sign: string, fill: Color, ink: Color): Element {
  return div()
    .absolute()
    .right(-3)
    .bottom(-4)
    .p(2)
    .rounded_full()
    .bg(ink)
    .child(
      div()
        .w(17)
        .h(17)
        .rounded_full()
        .bg(fill)
        .text_color(ink)
        .text_size(11)
        .font_weight(700)
        .line_height('17px')
        .text_center()
        .child(sign),
    )
}
