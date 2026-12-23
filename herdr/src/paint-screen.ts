import type { Context, Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import type { BannerView } from '../../core/view/banners'
import type { Block } from './blocks'
import type { ListPlace } from './list-places'
import type { DrawnTab } from './tab-counts'
import { blockEl } from './paint-blocks'
import { bannerEl, sessionNoteEl, tabsEl } from './paint-chrome'
import { listEl } from './paint-list'
import type { ListScroll } from './paint-list'
import { fitEl, spacedEls } from './paint-space'
import { EDGE, LINE, TEXT } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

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

type PageArgs = { top: PageTop; paint: Paint }

/** What a page draws, from its bar down, with a message in place of its list. */
export const messagePageEls = ({ top, paint, message }: PageArgs & { message: Element }): Element[] => [
  ...topEls(top, paint),
  message,
]

/** What a page draws, from its bar down to its list. */
export function listPageEls(
  args: PageArgs & {
    listPlace: ListPlace
    blocks: Block[]
    scroll: ListScroll | null
    isLeaving: boolean
    onListHeight: (size: { width: number; height: number }, cx: Context) => void
    onListUse: (cx: Context) => void
    onListClick: (cx: Context) => void
  },
): Element[] {
  const { top, paint, scroll, listPlace, blocks } = args

  return [
    ...topEls(top, paint),
    listEl({
      p: paint,
      scroll,
      place: listPlace,
      rows: spacedEls(blocks, paint, blockEl),
      isLeaving: args.isLeaving,
      onHeight: args.onListHeight,
      onUse: args.onListUse,
      onClick: args.onListClick,
    }),
  ]
}
