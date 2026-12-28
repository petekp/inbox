import { div } from 'gpui-kit'
import type { Context, Element, Entity } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { NEXT_FRAME_MS } from './block-glide'
import { nextMemory, type DrawMemory, type LeftSizes } from './draw-memory'
import type { Page, PageRow } from './paint-page'
import type { Paint, Theme } from './paint-theme'
import type { PanePages } from './pane-pages'
import {
  SLIDE_MS,
  atRest,
  glidingAt,
  leftOf,
  movedTo,
  pagesAt,
  setOffAt,
  topOf,
  type Slide,
  type SlidingPage,
} from './slide'

/** How wide the line down a sliding page's edge is. */
const EDGE_LINE = 1

/**
 * A page as it leaves. It keeps the views its rows had on screen, so Herdr draws none of them again. A page holds its own
 * closures only through the memory of the page after it: QuickJS frees objects that hold each other only in a collection,
 * which pauses a draw.
 */
export type LeavingPage = {
  rows: PageRow[]
  /** What the page draws around its rows' views. */
  els: (rows: Entity[]) => (Element | Entity)[]
  /** What its elements still show, which it goes on from when the slide is turned back. */
  memory: DrawMemory
}

type SlideHost = {
  readonly drawn: DrawMemory
  steps: { onScreen: Page | null; page: Page | null }
  sight: { isOut: boolean }
  reducedMotion: { isOn: boolean }
  paneWidth: number
}

/** How many of the pages the person left last keep their sizes. */
const MOST_LEFT = 8

/** The sizes of the pages left before, with those of the page `last` drew on top. */
function leftWith(last: DrawMemory, width: number): DrawMemory['left'] {
  const { place } = topOf(last.slide)
  const others = [...last.left].filter(([left]) => left !== place)
  const { heights, listHeight } = last
  const sizes: LeftSizes = { heights, listHeight, width }

  return new Map([...others, [place, sizes] as const].slice(-MOST_LEFT))
}

/**
 * What the page worked out for `pages` begins from, with the pages on the pane once it shows. The page swaps at once in a
 * pane that is out of sight or not measured yet, with reduced motion on, and when it `isShort` (`PaneSteps`).
 */
export function nextPageMemory(host: SlideHost, pages: PanePages, isShort: boolean, now: number): DrawMemory {
  const last = host.drawn
  const { place } = pages
  const canSlide = !host.sight.isOut && !host.reducedMotion.isOn && Number.isFinite(host.paneWidth) && !isShort
  const move = { to: place, turn: canSlide ? pages.turn : null, view: host.steps.onScreen?.leaving ?? null }
  const shown = host.sight.isOut ? atRest(last.slide) : pagesAt(last.slide, now)
  const isSamePage = place === topOf(last.slide).place
  const slide = isSamePage ? shown : movedTo(last.slide, move, now)
  const turnedBack = last.slide.find(page => page.view !== null && page.box === topOf(slide).box)?.view
  const { fades, boxes, insets } = turnedBack?.memory ?? last
  const left = isSamePage ? last.left : leftWith(last, host.paneWidth)
  const sizesLeft = isSamePage ? undefined : left.get(place)
  // gpui-kit reports no size again for an element that stays, so a page in the box of the one before goes on from its sizes.
  const isInNewBox = topOf(slide).box !== topOf(last.slide).box
  const wrapsAlike = sizesLeft?.width === host.paneWidth && sizesLeft.heights.isAtZoomOf(last.heights)
  const { heights, listHeight } = turnedBack?.memory ?? (isInNewBox && wrapsAlike ? sizesLeft : last)

  return { ...nextMemory({ ...last, heights, listHeight, fades, boxes, insets }), left, slide }
}

const stop = (_event: unknown, cx: Context): void => cx.stop_propagation()

/** Takes the presses and scrolls over the page that leaves. gpui-kit gives them to every page under the pointer. */
const coverEl = (): Element =>
  div()
    .id('leaving cover')
    .absolute()
    .inset_0()
    .on_mouse_down('left', stop)
    .on_mouse_up('left', stop)
    .on_scroll_wheel(stop)

/** The line down the leading edge of a page over another. It sits just outside the page, so none shows once a page rests. */
const edgeEl = (t: Theme): Element => div().absolute().top(0).bottom(0).left(-EDGE_LINE).w(EDGE_LINE).bg(t.border)

/** A page in the box that slides it across the pane. */
const slidingEl = (
  page: SlidingPage<LeavingPage>,
  width: number,
  isSliding: boolean,
  isOver: boolean,
  t: Theme,
): Element =>
  v_flex()
    .id(`page ${page.box}`)
    .absolute()
    .top(0)
    .left(leftOf(page, width))
    .size_full()
    .when(isSliding, e => e.bg(t.background).transition('left', { duration: SLIDE_MS, easing: 'ease-out' }))
    .when(isOver, e => e.child(edgeEl(t)))

type PageParts = {
  memory: DrawMemory
  /** The page's own rows. */
  rows: PageRow[]
  /** What the page draws around its rows' views, on top or as it leaves. */
  els: (rows: Entity[], isLeaving: boolean) => (Element | Entity)[]
  /** The pane around its pages. */
  pane: (pages: Element[]) => Element
  /** The pane's width at zoom 1. */
  width: () => number
  t: Theme
}

/** The page on top with the pages that slide out over or under it. Each row's key names its page's box, since sessions share row ids. */
export function slidingPage(parts: PageParts): Pick<Page, 'memory' | 'rows' | 'leaving' | 'screen' | 'rest'> {
  const { memory, els, pane, width, t } = parts
  const { box } = topOf(memory.slide)
  const rows = parts.rows.map(row => ({ ...row, key: `page ${box} ${row.key}` }))
  const leaving = memory.slide.flatMap(({ view }) => view ?? [])
  const rowsOf = (views: Entity[], page: LeavingPage): Entity[] => {
    const before = leaving
      .slice(0, leaving.indexOf(page))
      .reduce((count, other) => count + other.rows.length, rows.length)
    return views.slice(before, before + page.rows.length)
  }

  return {
    memory,
    rows: [...rows, ...leaving.flatMap(page => page.rows)],
    leaving: { rows: rows.map(({ key, draw }) => ({ key, draw })), els: views => els(views, true), memory },
    screen: views => {
      memory.slide = glidingAt(memory.slide, Date.now())
      const pages = pagesAt(memory.slide, Date.now())
      const isSliding = pages.length > 1

      return pane(
        pages.map((page, at) => {
          const el = slidingEl(page, width(), isSliding, at > 0, t)
          const { view } = page
          if (view === null) return el.children(els(views.slice(0, rows.length), false))
          return el.children(view.els(rowsOf(views, view))).child(coverEl())
        }),
      )
    },
    rest: () => void (memory.slide = atRest(memory.slide)),
  }
}

/** Sets off the slide whose start a draw just showed, and asks for the draw of its end. No page is worked out for it. */
export function setOffSlide(memory: DrawMemory, cx: Context): void {
  const isStart = memory.slide.some(page => page.startedAt === null)
  if (!isStart) return
  memory.slide = setOffAt(memory.slide, Date.now())
  cx.timer.after(NEXT_FRAME_MS, own => own.notify())
}

/** Whether two draws have the same box on top, so what the elements of one report holds for the other. */
export const isSameBox = (a: { slide: Slide<unknown> }, b: { slide: Slide<unknown> }): boolean =>
  topOf(a.slide).box === topOf(b.slide).box

/** Keeps the `height` Herdr gave the list of the page drawn with `memory`. Only the page on top is drawn again for it. */
export function takeListHeight(host: SlideHost, memory: DrawMemory, height: number, cx: { notify(): void }): void {
  const isOnTop = isSameBox(host.drawn, memory)
  const shown = isOnTop ? host.drawn : memory
  const waiting = host.steps.page?.memory
  if (shown.listHeight === height) return
  shown.listHeight = height
  if (waiting && isSameBox(waiting, memory)) waiting.listHeight = height
  if (isOnTop) cx.notify()
}

type SizedHost = { readonly drawn: DrawMemory; steps: { page: Page | null; sized(isDrawDue: boolean): void } }

/** What takes the sizes Herdr reports for the elements of the page drawn with `memory`. */
export const sizeReportsOf =
  (host: SizedHost, memory: DrawMemory, zoom: number): Paint['sizeReport'] =>
  (key, isWidthDrawn, blockId) => {
    const { steps } = host
    memory.heights.drawn(key)
    return (size, rowCx) => {
      const isOnTop = isSameBox(host.drawn, memory)
      const { heights } = isOnTop ? host.drawn : memory
      // Herdr reports a size once, so a finished page that waits for its draw takes it too.
      const waiting = steps.page && isSameBox(steps.page.memory, memory) ? steps.page.memory.heights : heights
      const isFirstWidth = isWidthDrawn === true && heights.widthOf(key) === undefined
      const isDrawDue = heights.measure(key, size, zoom, isWidthDrawn, blockId)
      if (waiting !== heights) waiting.measure(key, size, zoom, isWidthDrawn, blockId)
      // A row that hides its words until their widths are known shows them in the next frame, not after a whole step.
      if (isFirstWidth) rowCx.notify()
      if (isOnTop) steps.sized(isDrawDue)
    }
  }
