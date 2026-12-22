import type { Context, Element, FocusHandle } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import type { BannerView } from '../../core/view/banners'
import type { ShownTab } from '../../core/view/tabs'
import type { Block } from './blocks'
import type { DrawnTab } from './tab-counts'
import { blockEl } from './paint-blocks'
import {
  bannerEl,
  footerEl,
  sessionNoteEl,
  tabsEl,
  type FooterAncestorCell,
  type FooterExtra,
  type FooterTabCell,
} from './paint-chrome'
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
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(TEXT)
    .line_height(LINE)
    .on_size_change(onWidth)
}

export function inboxScreenEl(args: {
  root: ReturnType<typeof rootScreenEl>
  focus: FocusHandle | null | undefined
  showTopTabs?: boolean
  zoomedHeader?: Element | null
  footerTabs?: FooterTabCell[]
  footerAncestors?: FooterAncestorCell[]
  footerExtra?: FooterExtra
  listPlace?: ShownTab | 'help' | 'group' | 'all'
  tabs: DrawnTab[]
  banners: BannerView[]
  trimmedNote: string | null
  blocks: Block[]
  /** The place in the list of the row this draw brings to the top, or null. */
  topRow: number | null
  isHelpShown: boolean
  tab: ShownTab
  paint: Paint
  scroll: ListScroll | null
  cx: Context
  onKey: (keystroke: string, cx: Context) => void
  onListHeight: (size: { width: number; height: number }, cx: Context) => void
  onListUse: (cx: Context) => void
  onListClick: () => void
}): Element {
  const {
    root,
    focus,
    showTopTabs,
    zoomedHeader,
    footerTabs,
    footerAncestors,
    footerExtra,
    listPlace,
    tabs,
    banners,
    trimmedNote,
    blocks,
    topRow,
    isHelpShown,
    tab,
    paint,
    scroll,
    cx,
  } = args
  const { t } = paint

  return root
    .when(focus !== null, e => (focus ? e.track_focus(focus) : e))
    .on_key_down((event, keyCx) => args.onKey(event.keystroke, keyCx))
    .when(showTopTabs !== false, e => e.child(fitEl('tabs', paint, tabsEl(tabs, isHelpShown, paint))))
    .when(zoomedHeader != null, e => (zoomedHeader ? e.child(zoomedHeader) : e))
    .child(
      fitEl(
        'chrome',
        paint,
        v_flex()
          .children(banners.map(b => bannerEl(b, t).mt(EDGE)))
          .when(trimmedNote !== null, e => e.child(sessionNoteEl(trimmedNote ?? '', t))),
      ),
    )
    .child(
      listEl({
        p: paint,
        scroll,
        place: listPlace ?? (isHelpShown ? 'help' : tab),
        cx,
        rows: spacedEls(blocks, paint, blockEl),
        topRow,
        onHeight: args.onListHeight,
        onUse: args.onListUse,
        onClick: args.onListClick,
      }),
    )
    .child(footerEl(footerTabs ?? [], isHelpShown, paint, footerAncestors ?? [], footerExtra ?? {}))
}
