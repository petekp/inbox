import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { BACK_TO_ALL, GO_THERE } from './blocks'
import { FILL_PAD_X_PT } from '../../core/view/layout'
import { HELP_COPY } from '../../core/view/help'
import {
  BUTTON_H,
  CONTROL_GAP,
  EDGE,
  FILL_RADIUS,
  HELP_ICON,
  HELP_ICON_TEXT,
  pressedFillOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { Bar } from './pane-pages'

/** The widest the way back draws its page's name, so a long one leaves the page's own title room. */
const BACK_MAX_W = 130
const NARROW_BACK_MAX_W = 64

type BarParts = {
  bar: Bar
  isHelpShown: boolean
  onBack: (cx: Context) => void
  onHelp: (cx: Context) => void
  /** Goes to the page's terminal, when it is another terminal's inbox, or null. */
  onGo: ((cx: Context) => void) | null
}

/** Help's icon: a question mark in a circle, in the color of the text around it. */
const helpIconEl = (t: Theme, isSelected: boolean): Element =>
  h_flex()
    .w(HELP_ICON)
    .h(HELP_ICON)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(HELP_ICON / 2)
    .border_1()
    .border_color(isSelected ? t.foreground : t.muted)
    .when(!isSelected, e => e.hover(s => s.border_color(t.foreground)))
    .text_size(HELP_ICON_TEXT)
    .font_semibold()
    .child(HELP_COPY.icon)

/** A quiet button with a text label in the bar. */
const barButtonEl = (id: string, onClick: (cx: Context) => void, { t }: Paint) =>
  h_flex()
    .id(id)
    .flex_none()
    .h(BUTTON_H)
    .px(FILL_PAD_X_PT)
    .items_center()
    .rounded(FILL_RADIUS)
    .text_color(t.muted)
    .hover(s => s.bg(t.hover))
    .active(s => s.bg(pressedFillOf(t)))
    .on_click((_e, cx) => onClick(cx))

/** `isBare` leaves out the name of the page above. */
function backEl(back: NonNullable<Bar['back']>, isBare: boolean, onBack: BarParts['onBack'], p: Paint): Element {
  return barButtonEl('back', onBack, p)
    .ml(-FILL_PAD_X_PT)
    .mr(EDGE)
    .accessibility_label(`Back to ${back.label}`)
    .child(
      div()
        .flex_none()
        .max_w(p.isNarrow ? NARROW_BACK_MAX_W : BACK_MAX_W)
        .truncate()
        .child(isBare ? '‹' : `‹ ${back.label}`),
    )
}

/**
 * The bar at the top of every page: the way back to the page above, the page's name, Go there on another terminal's
 * inbox, and Help. The name starts at the list's left edge, or `EDGE` past the way back's fill. A long one is cut before
 * Go there, or at Help's fill, whose padding is the space before its icon.
 */
export function barEl(parts: BarParts, p: Paint): Element {
  const { bar, isHelpShown, onBack, onHelp, onGo } = parts
  const { t } = p
  // A narrow pane with Go there has no room for a session's name beside the page's own.
  const isBackBare = p.isNarrow && onGo !== null && bar.back?.label !== BACK_TO_ALL

  return h_flex()
    .id('page-bar')
    .flex_none()
    .px(EDGE)
    .py(CONTROL_GAP)
    .items_center()
    .children(bar.back ? [backEl(bar.back, isBackBare, onBack, p)] : [])
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap_x(CONTROL_GAP)
        .when(onGo !== null, e => e.mr(CONTROL_GAP))
        .child(div().id('page-title').min_w(0).truncate().font_semibold().child(bar.title))
        .children(onGo ? [barButtonEl('go-there', onGo, p).child(GO_THERE)] : []),
    )
    .child(
      h_flex()
        .id('help')
        .flex_none()
        .h(BUTTON_H)
        .px(FILL_PAD_X_PT)
        .mr(-FILL_PAD_X_PT)
        .items_center()
        .rounded(FILL_RADIUS)
        .accessibility_label(HELP_COPY.name)
        .when(isHelpShown, e => e.text_color(t.foreground))
        .when(!isHelpShown, e =>
          e
            .text_color(t.muted)
            .hover(s => s.text_color(t.foreground))
            .active(s => s.text_color(t.foreground).bg(pressedFillOf(t))),
        )
        .on_click((_e, cx) => onHelp(cx))
        .child(helpIconEl(t, isHelpShown)),
    )
}
