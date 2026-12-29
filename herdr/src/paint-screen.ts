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
import { COMMENT_BINDINGS, POINTS_CONTEXT } from './points-keys'

/** Paints the panel's root box with the background, text style and width listener shared by every screen. */
export function rootScreenEl(t: Theme, onWidth: (size: { width: number; height: number }, cx: Context) => void) {
  return v_flex()
    .id('inbox')
    .size_full()
    .min_h(0)
    .relative()
    .overflow_hidden()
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
  banners: BannerView[]
  /** A line about the whole page, such as that the host trimmed the session, or null. */
  note: string | null
}

const topEls = ({ bar, tabs, banners, note }: PageTop, p: Paint): Element[] => [
  bar,
  ...(tabs.length > 0 ? [fitEl('tabs', p, tabsEl(tabs, p))] : []),
  fitEl(
    'chrome',
    p,
    v_flex()
      .children(banners.map(b => bannerEl(b, p).mt(EDGE)))
      .when(note !== null, e => e.child(sessionNoteEl(note ?? '', p))),
  ),
]

/** A key as the person pressed it, and the character it types. */
export type TypedKey = Pick<KeyEvent, 'keystroke' | 'key_char'>

type PaneArgs = {
  root: ReturnType<typeof rootScreenEl>
  focus: FocusHandle | null
  /** The pane's own context for what the person does on the pane itself, rather than on a row. */
  own: (cx: Context) => PaneContext
  onKey: (key: TypedKey, cx: PaneContext) => void
  isPointsShown: boolean
}

/** The pane around its `pages`, which takes the keys. */
export const paneEl = ({ root, focus, own, onKey, isPointsShown }: PaneArgs, pages: Element[]): Element =>
  root
    .when(focus !== null, e => (focus ? e.track_focus(focus) : e))
    .on_key_down((event, cx) => onKey(event, own(cx)))
    .when(isPointsShown, e =>
      COMMENT_BINDINGS.reduce(
        (el, { action, keystroke }) => el.on_action(action, (_e, cx) => onKey({ keystroke }, own(cx))),
        e.key_context(POINTS_CONTEXT),
      ),
    )
    .children(pages)

/** Holds an open field no row draws yet, out of sight: Herdr takes the keys from a field that nothing draws. */
const heldFieldEl = (field: TextareaState): Element =>
  div().absolute().top(0).left(0).w_full().h(0).overflow_hidden().opacity(0).child(Textarea.new(field).w_full())

type PageArgs = { top: PageTop; paint: Paint }

/** What a page draws, from its bar down, with a message in place of its list. */
export const messagePageEls = ({ top, paint, message }: PageArgs & { message: Entity[] }): (Element | Entity)[] => [
  ...topEls(top, paint),
  ...message,
]

/** What a page draws, from its bar down to its list. */
export function listPageEls(
  args: PageArgs & {
    listPlace: ListPlace
    rows: Entity[]
    isLeaving: boolean
    /** The open field that no row of this page draws yet, or null. */
    heldField: TextareaState | null
    scroll: ListScroll | null
    own: (cx: Context) => PaneContext
    scrolling: (cx: Context) => PaneContext
    onListHeight: (size: { width: number; height: number }, cx: Context) => void
    onListUse: (cx: PaneContext) => void
    onListClick: (cx: PaneContext) => void
  },
): Element[] {
  const { top, paint, listPlace, heldField } = args
  const list = listEl({
    p: paint,
    scroll: args.scroll,
    place: listPlace,
    rows: args.rows,
    isLeaving: args.isLeaving,
    own: args.own,
    scrolling: args.scrolling,
    onHeight: args.onListHeight,
    onUse: args.onListUse,
    onClick: args.onListClick,
  })

  return [...topEls(top, paint), list, ...(heldField === null ? [] : [heldFieldEl(heldField)])]
}
