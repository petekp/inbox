import type { ShownTab } from '../../core/view/tabs'
import { Background, PathBuilder, div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { ScrollHandle } from 'gpui-base'
import type { BannerTone } from '../../core/view/tones'
import { fitTabs, tabName } from '../../core/view/tabs'
import { OPEN_HERE_COMMAND } from '../../core/view/degraded'
import { BANNER_PAD_Y_PT, BOX_BORDER_PT, FILL_PAD_X_PT } from '../../core/view/layout'
import { SCROLL_FADE_MS, SCROLL_FADE_PT, listEdges, type ListEdges } from '../../core/view/scroll-fades'
import type { Tone } from './blocks'
import type { NoticeBanner } from './notice-banner'
import { fadeEl } from './paint-parts'
import { countEl } from './paint-tab-count'
import type { DrawnTab } from './tab-counts'
import {
  BOX_RADIUS,
  BUTTON_H,
  CONTROL_GAP,
  EDGE,
  FILL_INSET,
  INSET,
  SMALL_GAP,
  FILL_RADIUS,
  colorOf,
  pressedFillOf,
  tint,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/**
 * A session's tabs with their counts. The first tab's fill starts where the rows' fills do, with its label on the
 * panel's edge. A tab is a pill of a button's size, and only the selected tab's label is bold. Every tab takes the hover
 * color. A tab that took it only while not selected would keep it after the next selection, until the pointer moves.
 * The tabs show their words where the row in words fits on one line, else their symbols, as `fitTabs` decides. The
 * words never wrap, so a draw before the copy's new width reaches the look cuts the row instead of changing its height.
 */
export function tabsEl(tabs: DrawnTab[], p: Paint): Element {
  const { t } = p
  const wordsWidth = p.heights.widthOf(TAB_WORDS)
  const isWordsFit = wordsWidth === undefined || wordsWidth <= p.tabRowRoom
  const { naming } = fitTabs([p.tabRowRoom], name => name === 'symbols' || isWordsFit)

  return h_flex()
    .relative()
    .flex_none()
    .when(naming === 'symbols', e => e.flex_wrap())
    .px(FILL_INSET)
    .pb(CONTROL_GAP)
    .gap_x(SMALL_GAP)
    .gap_y(CONTROL_GAP)
    .items_center()
    .children(
      tabs.map(tab => {
        const isTabSelected = tab.isSelected
        const isCountGone = tab.count === 'fading' || tab.count === 'closing'

        return h_flex()
          .id(`tab ${tab.id}`)
          .h(BUTTON_H)
          .px(FILL_PAD_X_PT)
          .items_center()
          .rounded(FILL_RADIUS)
          .accessibility_label(tab.badge && !isCountGone ? `${tab.label}, ${tab.badge}` : tab.label)
          .hover(s => s.text_color(t.foreground))
          .when(isTabSelected, e => e.bg(t.raised).text_color(t.foreground).font_semibold())
          .when(!isTabSelected, e => e.text_color(t.muted).active(s => s.text_color(t.foreground).bg(pressedFillOf(t))))
          .when(naming === 'symbols', e => e.tooltip(tab.label))
          .on_click((e, cx) => {
            if (p.takesClick(e, null)) p.pick(tab.id, cx)
          })
          .child(tabName(tab, naming))
          .when(tab.badge !== null, e => e.child(countEl(tab, tabToneOf(tab.id), p)))
      }),
    )
    .child(tabWordsEl(tabs, p))
}

/** A tab's count takes its tab's color. */
const tabToneOf = (tab: ShownTab): Tone => (tab === 'overview' ? null : tab)

/** The key the tab row in words reports its width under. */
const TAB_WORDS = 'tab words'

/**
 * The tab row in words on one line, drawn hidden, whose width says whether the words fit. Every label is bold, as the
 * selected tab's is, so a switch of tab does not change the fit. It measures the words while the row shows symbols.
 */
function tabWordsEl(tabs: DrawnTab[], p: Paint): Element {
  return h_flex()
    .id(TAB_WORDS)
    .absolute()
    .top(0)
    .left(0)
    .opacity(0)
    .whitespace_nowrap()
    .gap_x(SMALL_GAP)
    .font_semibold()
    .on_size_change(p.sizeReport(TAB_WORDS, true))
    .children(
      tabs.map(tab =>
        h_flex()
          .flex_none()
          .px(FILL_PAD_X_PT)
          .child(tab.label)
          .when(tab.badge !== null, e =>
            e.child(
              div()
                .pl(SMALL_GAP)
                .font_normal()
                .child(tab.badge ?? ''),
            ),
          ),
      ),
    )
}

/**
 * `text` with its `/inbox here` kept on one line. A line can otherwise break after the slash or at the space. A word
 * joiner, which draws nothing, and a no-break space stop both.
 */
export const withWholeCommand = (text: string): string =>
  text.replaceAll(OPEN_HERE_COMMAND, OPEN_HERE_COMMAND.replace('/', '/\u2060').replace(' ', '\u00a0'))

/** A question draws in a notice's blue, as in the other looks. */
const BANNER_TONES: Record<BannerTone, Tone> = { error: 'error', warning: 'warning', notice: 'notice', ask: 'notice' }

const toneOf = (b: NoticeBanner, t: Theme) => colorOf(t, b.over === undefined ? BANNER_TONES[b.tone] : 'muted')

/** A banner's fill: its tone at a faint share. */
export const bannerFillOf = (b: NoticeBanner, t: Theme) => tint(toneOf(b, t), 0.09)

/**
 * A message in a box tinted with the tone of what it says, from edge to edge. The buttons that act on its problem draw
 * at its right end, as the Codex tab's banner draws its key, or under the text when `areButtonsUnder`, so a long text
 * keeps the box's width. `under`, such as a press's result, goes below the text and the buttons, so the buttons stay
 * still when it appears. The box lines up with the rows' fills, and its text with theirs. A notice that is `over` is
 * muted, and its body is laid out unseen, so the box keeps its height.
 */
export function bannerEl(
  b: NoticeBanner,
  p: Pick<Paint, 't' | 'edge'>,
  buttons: Element[] = [],
  under: Element | null = null,
  after?: string,
  areButtonsUnder = false,
): Element {
  const { t } = p
  const tone = toneOf(b, t)
  const lead = div().font_semibold().text_color(tone).child(b.lead)
  const body = () => div().child(withWholeCommand(b.body ?? ''))
  const overEl = () =>
    div()
      .relative()
      .child(body().opacity(0))
      .child(
        div()
          .absolute()
          .top(0)
          .left(0)
          .right(0)
          .text_color(t.muted)
          .child(b.over ?? ''),
      )
  const text = v_flex()
    .flex_1()
    .min_w(0)
    .whitespace_normal()
    .child(after ? h_flex().child(lead).child(div().text_color(t.muted).child(after)) : lead)
    .when(b.body !== null, e => e.child(b.over === undefined ? body() : overEl()))
  const row = (areButtonsUnder ? v_flex().items_start() : h_flex().items_center())
    .gap(INSET)
    .child(text)
    .when(buttons.length > 0, e => e.child(h_flex().flex_none().gap(CONTROL_GAP).children(buttons)))

  return v_flex()
    .mx(FILL_INSET)
    .px(FILL_PAD_X_PT - BOX_BORDER_PT)
    .py(BANNER_PAD_Y_PT)
    .rounded(BOX_RADIUS)
    .border_1()
    .border_color(tint(tone, 0.3))
    .bg(bannerFillOf(b, t))
    .child(row)
    .children(under ? [under] : [])
}

/** A line under the tabs that says something about the whole session, such as that the host trimmed it. */
export const sessionNoteEl = (text: string, p: Pick<Paint, 't' | 'edge'>): Element =>
  div().px(p.edge).pt(EDGE).whitespace_normal().text_color(p.t.muted).child(text)

const FILL = PathBuilder.fill()
  .add_polygon(
    [
      [0, 0],
      ['100%', 0],
      ['100%', '100%'],
      [0, '100%'],
    ],
    true,
  )
  .build()

/** A box that goes from `paper` at its top, or its bottom, to clear. */
export const edgeFade = (paper: Theme['background'], isTop: boolean) =>
  window.paint_path(FILL, Background.linear_gradient(isTop ? 180 : 0, tint(paper, 1), tint(paper, 0)))

/** A list's edges before its first read. A fade drawn at an end lies over the list's empty space there, so it cannot be seen. */
export const UNREAD_EDGES: ListEdges = { isAbove: true, isBelow: true }

export const edgesOf = (scroll: ScrollHandle): ListEdges =>
  listEdges(scroll.offset().y, scroll.viewport_size().height, scroll.content_size().height)

/** The names of the fades at the list's edges. */
export const SCROLL_FADES = { top: 'scroll fade top', bottom: 'scroll fade bottom' }

/**
 * A fade from the pane's background to clear, over the list's padding at one edge, where rows that scroll under the edge
 * fade out. It fades in while rows sit past that edge, `isShown`, and out once the list reaches the edge.
 */
export function scrollFadeEl(p: Paint, edge: 'top' | 'bottom', isShown: boolean): Element {
  const isTop = edge === 'top'
  const name = SCROLL_FADES[edge]
  const glide = { duration: isShown ? SCROLL_FADE_MS.enter : SCROLL_FADE_MS.leave }
  const path = edgeFade(p.t.background, isTop).id(name)

  return fadeEl(path, name, isShown ? 1 : 0, glide, p)
    .absolute()
    .left(0)
    .right(0)
    .when(isTop, e => e.top(0).h(SCROLL_FADE_PT.top))
    .when(!isTop, e => e.bottom(0).h(SCROLL_FADE_PT.bottom))
}
