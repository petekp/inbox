import { div } from 'gpui-kit'
import type { Context, Element, Entity, FocusHandle, KeyEvent } from 'gpui-kit'
import { Textarea, v_flex } from 'gpui-base'
import type { TextareaState } from 'gpui-base'
import type { BannerView } from '../../core/view/banners'
import type { ListPlace } from './list-places'
import type { PaneContext } from './paint-context'
import type { DrawnTab } from './tab-counts'
import { bannerEl, sessionNoteEl, tabsEl } from './paint-chrome'
import { listEl } from './paint-list'
import type { ListScroll } from './paint-list'
import { fitEl } from './paint-space'
import { EDGE, LINE, TEXT } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** Paints the panel's root box with the background, text style and width listener shared by every screen. */
export function rootScreenEl(t: Theme, onWidth: (size: { width: number; height: number }, cx: Context) => void) {
  return v_flex()
    .id('inbox')
    .size_full()
    .min_h(0)
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(TEXT)
    .line_height(LINE)
    .on_size_change(onWidth)
}

/** What every page draws above its list or message: its bar, its tabs, and what it says about the whole session. */
export type PageTop = {
  bar: Element
  /** The session's tabs, or none on All, on Help and on a session with only a message to show. */
  tabs: DrawnTab[]
  /** The line that says the page is another terminal's inbox, or null. */
  otherTerminal: Element | null
  banners: BannerView[]
  /** A line about the whole page, such as that the host trimmed the session, or null. */
  note: string | null
}

const topEls = ({ bar, tabs, otherTerminal, banners, note }: PageTop, p: Paint): Element[] => [
  bar,
  ...(tabs.length > 0 ? [fitEl('tabs', p, tabsEl(tabs, p))] : []),
  fitEl(
    'chrome',
    p,
    v_flex()
      .children(otherTerminal ? [otherTerminal] : [])
      .children(banners.map(b => bannerEl(b, p.t).mt(EDGE)))
      .when(note !== null, e => e.child(sessionNoteEl(note ?? '', p.t))),
  ),
]

/** A key as the person pressed it, and the character it would type. */
export type TypedKey = Pick<KeyEvent, 'keystroke' | 'key_char' | 'modifiers'>

type ScreenArgs = {
  root: ReturnType<typeof rootScreenEl>
  focus: FocusHandle | null
  top: PageTop
  paint: Paint
  /** The pane's own context for what the person does on the pane itself, rather than on a row. */
  own: (cx: Context) => PaneContext
  onKey: (key: TypedKey, cx: PaneContext) => void
}

const screenEl = ({ root, focus, top, paint, own, onKey }: ScreenArgs, body: (Element | Entity)[]): Element =>
  root
    .when(focus !== null, e => (focus ? e.track_focus(focus) : e))
    .on_key_down((event, cx) => onKey(event, own(cx)))
    .children(topEls(top, paint))
    .children(body)

/** Holds an open field no row draws yet, out of sight: Herdr takes the keys from a field that nothing draws. */
const heldFieldEl = (field: TextareaState): Element =>
  div().absolute().top(0).left(0).w_full().h(0).overflow_hidden().opacity(0).child(Textarea.new(field).w_full())

/** A page with a message in place of its list. */
export const messageScreenEl = (args: ScreenArgs & { message: Entity }): Element => screenEl(args, [args.message])

/** A page with its list. */
export function listScreenEl(
  args: ScreenArgs & {
    listPlace: ListPlace
    rows: Entity[]
    /** The open field that no row of this page draws yet, or null. */
    heldField: TextareaState | null
    scroll: ListScroll | null
    scrolling: (cx: Context) => PaneContext
    onListHeight: (size: { width: number; height: number }, cx: Context) => void
    onListUse: (cx: PaneContext) => void
    onListClick: (cx: PaneContext) => void
  },
): Element {
  const { paint, scroll, listPlace, rows, heldField } = args
  const list = listEl({
    p: paint,
    scroll,
    place: listPlace,
    rows,
    own: args.own,
    scrolling: args.scrolling,
    onHeight: args.onListHeight,
    onUse: args.onListUse,
    onClick: args.onListClick,
  })

  return screenEl(args, heldField === null ? [list] : [list, heldFieldEl(heldField)])
}
