import type { Context, Element, FocusHandle } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import type { BannerView } from '../../core/view/banners'
import type { ShownTab } from '../../core/view/tabs'
import type { Block } from './blocks'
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
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(TEXT)
    .line_height(LINE)
    .on_size_change(onWidth)
}

/** Paints the full inbox tab screen: tabs, banners, session note and scrolling list of blocks. */
export function inboxScreenEl(args: {
  root: ReturnType<typeof rootScreenEl>
  focus: FocusHandle | null | undefined
  header?: Element | null
  overlay?: Element | null
  tabs: DrawnTab[]
  banners: BannerView[]
  trimmedNote: string | null
  blocks: Block[]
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
  const { root, focus, header, overlay, tabs, banners, trimmedNote, blocks, isHelpShown, tab, paint, scroll, cx } = args
  const { t } = paint

  return root
    .when(focus !== null, e => (focus ? e.track_focus(focus) : e))
    .on_key_down((event, keyCx) => args.onKey(event.keystroke, keyCx))
    .when(Boolean(header), e => e.child(header!))
    .child(fitEl('tabs', paint, tabsEl(tabs, isHelpShown, paint)))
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
        place: isHelpShown ? 'help' : tab,
        cx,
        rows: spacedEls(blocks, paint, b => blockEl(b, paint)),
        onHeight: args.onListHeight,
        onUse: args.onListUse,
        onClick: args.onListClick,
      }),
    )
    .when(Boolean(overlay), e => e.relative().child(overlay!))
}
