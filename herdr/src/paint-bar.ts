import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { HELP_COPY } from '../../core/view/help'
import {
  BUTTON_H,
  CONTROL_GAP,
  EDGE,
  FILL_RADIUS,
  HELP_ICON,
  HELP_ICON_TEXT,
  INSET,
  TEXT_PILL_PAD_X,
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

function backEl(back: NonNullable<Bar['back']>, onBack: BarParts['onBack'], p: Paint): Element {
  const { t } = p

  return h_flex()
    .id('back')
    .flex_none()
    .h(BUTTON_H)
    .px(TEXT_PILL_PAD_X)
    .ml(-TEXT_PILL_PAD_X)
    .items_center()
    .rounded(FILL_RADIUS)
    .text_color(t.muted)
    .accessibility_label(`Back to ${back.label}`)
    .hover(s => s.bg(t.hover))
    .active(s => s.bg(pressedFillOf(t)))
    .on_click((_e, cx) => onBack(cx))
    .child(
      div()
        .flex_none()
        .max_w(p.isNarrow ? NARROW_BACK_MAX_W : BACK_MAX_W)
        .truncate()
        .child(`‹ ${back.label}`),
    )
}

/**
 * The bar at the top of every page: the way back to the page above, the page's name, and Help. Equal growing room on each
 * side keeps the name at the pane's centre, with or without a way back. Neither side narrows below its button, so a long
 * name takes the room between the two buttons and is cut there.
 */
export function barEl(parts: BarParts, p: Paint): Element {
  const { bar, isHelpShown, onBack, onHelp } = parts
  const { t } = p

  return h_flex()
    .id('page-bar')
    .flex_none()
    .px(EDGE)
    .py(CONTROL_GAP)
    .gap_x(CONTROL_GAP)
    .items_center()
    .border_b(1)
    .border_color(t.border)
    .child(
      h_flex()
        .flex_1()
        .children(bar.back ? [backEl(bar.back, onBack, p)] : []),
    )
    .child(div().id('page-title').min_w(0).truncate().font_semibold().child(bar.title))
    .child(
      h_flex()
        .flex_1()
        .justify_end()
        .child(
          h_flex()
            .id('help')
            .flex_none()
            .h(BUTTON_H)
            .px(INSET)
            .mr(-INSET)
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
        ),
    )
}

/** The line that says a page is another terminal's inbox, with the way to that terminal. */
export function otherTerminalEl(onGo: (cx: Context) => void, p: Paint): Element {
  const { t } = p

  return h_flex()
    .id('other-terminal')
    .mx(EDGE)
    .mt(CONTROL_GAP)
    .px(INSET)
    .py(CONTROL_GAP)
    .gap_x(INSET)
    .items_center()
    .rounded(FILL_RADIUS)
    .bg(t.raised)
    .text_color(t.muted)
    .child(div().flex_1().min_w(0).whitespace_normal().child("Another terminal's inbox"))
    .child(
      h_flex()
        .id('go-to-terminal')
        .flex_none()
        .px(TEXT_PILL_PAD_X)
        .mx(-TEXT_PILL_PAD_X)
        .rounded(FILL_RADIUS)
        .font_semibold()
        .text_color(t.foreground)
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((_e, cx) => onGo(cx))
        .child('Go to it'),
    )
}
