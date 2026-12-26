import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { BACK_TO_ALL } from './blocks'
import { FILL_PAD_X_PT } from '../../core/view/layout'
import { HELP_COPY } from '../../core/view/help'
import { terminalArrowEl } from './paint-chevron'
import {
  BUTTON_H,
  CONTROL_GAP,
  EDGE,
  FILL_RADIUS,
  HELP_ICON,
  HELP_ICON_TEXT,
  SMALL_GAP,
  pressedFillOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { Bar } from './pane-pages'

/** The widest the way back draws its page's name, so a long one leaves the page's own title room. */
const BACK_MAX_W = 130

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

/** A button in the bar that takes its fill's left padding back, so its label starts where text with no fill would. */
const barButtonEl = (id: string, onClick: (cx: Context) => void, { t }: Paint) =>
  h_flex()
    .id(id)
    .h(BUTTON_H)
    .px(FILL_PAD_X_PT)
    .ml(-FILL_PAD_X_PT)
    .items_center()
    .rounded(FILL_RADIUS)
    .hover(s => s.bg(t.hover))
    .active(s => s.bg(pressedFillOf(t)))
    .on_click((_e, cx) => onClick(cx))

/** A narrow pane has no room for a session's name beside the page's own, so the way back to one is ‹ alone. */
function backEl(back: NonNullable<Bar['back']>, onBack: BarParts['onBack'], p: Paint): Element {
  const isBare = p.isNarrow && back.label !== BACK_TO_ALL
  return barButtonEl('back', onBack, p)
    .flex_none()
    .mr(EDGE)
    .text_color(p.t.muted)
    .accessibility_label(`Back to ${back.label}`)
    .child(
      div()
        .flex_none()
        .max_w(BACK_MAX_W)
        .truncate()
        .child(isBare ? '‹' : `‹ ${back.label}`),
    )
}

/** The page's name. A long one is cut. */
const nameEl = (name: string): Element => div().id('page-title').min_w(0).truncate().font_semibold().child(name)

/**
 * The name of another terminal's session, with a ↗ after it that always shows. The whole button goes to that terminal.
 * A bright copy of the ↗ over the button fades in on hover, since the kit styles an element only on its own hover.
 */
const goThereEl = (name: string, onGo: NonNullable<BarParts['onGo']>, p: Paint): Element =>
  barButtonEl('go-there', onGo, p)
    .relative()
    .min_w(0)
    .gap(SMALL_GAP)
    .accessibility_label(`${name}, go to its terminal`)
    .child(nameEl(name))
    .child(terminalArrowEl(p.t.muted))
    .child(
      h_flex()
        .id('go-there bright')
        .absolute()
        .top(0)
        .bottom(0)
        .left(0)
        .right(0)
        .pr(FILL_PAD_X_PT)
        .items_center()
        .justify_end()
        .opacity(0)
        .hover(s => s.opacity(1))
        .child(terminalArrowEl(p.t.foreground)),
    )

/**
 * The bar at the top of every page: the way back to the page above, the page's name and Help. On another terminal's
 * inbox the name is the button that goes there. The name starts at the list's left edge, or `EDGE` past the way back's
 * fill. A long one is cut before its ↗, or at Help's fill, whose padding is the space before its icon.
 */
export function barEl(parts: BarParts, p: Paint): Element {
  const { bar, isHelpShown, onBack, onHelp, onGo } = parts
  const { t } = p

  return h_flex()
    .id('page-bar')
    .flex_none()
    .px(EDGE)
    .py(CONTROL_GAP)
    .items_center()
    .children(bar.back ? [backEl(bar.back, onBack, p)] : [])
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .when(onGo !== null, e => e.mr(CONTROL_GAP))
        .child(onGo ? goThereEl(bar.title, onGo, p) : nameEl(bar.title)),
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
