import { NEXT_FRAME_MS } from './block-glide'

/** Which way a page comes into view: `in` from the right, over the page it was opened from, or `back` from under it. */
export type Turn = 'in' | 'back'

/** How long a page takes to slide into view. */
export const SLIDE_MS = 260

/** Where a page's left edge is, in widths of the pane: in view, past its right edge, or partway out under another page. */
const IN_VIEW = 0
const RIGHT = 1
const UNDER = -1 / 4

/** A page on the pane, in a box of its own. `View` is what draws a page that leaves. */
export type SlidingPage<View> = {
  /** Names the box. A page keeps its box while it shows, so a slide turned back partway starts from where the page is. */
  box: number
  /** Names the page. */
  place: string
  /** Where the page is in the draw that puts it there, and where Herdr then glides it to. */
  from: number
  to: number
  /** When the draw that set off its glide started, or null before that draw. */
  startedAt: number | null
  /** Draws the page as it leaves, or null for the page the person is on. */
  view: View | null
}

/**
 * The pages on the pane, across draws, from the lowest up. Herdr runs the `left` transition of each page's box once its
 * target changes, so a slide takes three draws: one at its start, one at its end, which Herdr glides to, and one without
 * the page that left. A move during a slide leaves the pages that are still leaving to finish.
 */
export type Slide<View> = readonly SlidingPage<View>[]

/** A move from the page at `from` to the one at `to`. It slides unless `turn` or `view`, which draws the page it leaves, is null. */
type PageMove<View> = { from: string; to: string; turn: Turn | null; view: View | null }

export const FIRST_PAGE: Slide<never> = [{ box: 0, place: '', from: IN_VIEW, to: IN_VIEW, startedAt: 0, view: null }]

const endOf = (startedAt: number): number => startedAt + SLIDE_MS + NEXT_FRAME_MS

const setOff = <View>(page: SlidingPage<View>, now: number): SlidingPage<View> => ({ ...page, startedAt: now })

/** Whether `page` has left the pane by `now`. */
const hasLeft = <View>({ view, startedAt }: SlidingPage<View>, now: number): boolean =>
  view !== null && startedAt !== null && now >= endOf(startedAt)

/** Whether the page named `place` is still on its way out at `now`, so a move to it turns it round. */
export const isLeaving = <View>(slide: Slide<View>, place: string, now: number): boolean =>
  slide.some(page => page.view !== null && page.place === place && !hasLeft(page, now))

/** The pages the draw at `now` shows, after `move` when it shows another page than the last draw. */
export function slideAt<View>(last: Slide<View>, move: PageMove<View> | null, now: number): Slide<View> {
  const pages = last.filter(page => !hasLeft(page, now))
  if (move === null) return pages.map(page => (page.startedAt === null ? setOff(page, now) : page))
  const { from, to, turn, view } = move
  const box = Math.max(...last.map(page => page.box)) + 1
  if (turn === null || view === null)
    return [{ box, place: to, from: IN_VIEW, to: IN_VIEW, startedAt: now, view: null }]
  const isIn = turn === 'in'
  const isTurnedBack = pages.some(page => page.view !== null && page.place === to)
  const leaving = { place: from, to: isIn ? UNDER : RIGHT, startedAt: isTurnedBack ? now : null, view }
  const moved = pages.map(page => {
    if (page.view === null) return { ...page, ...leaving, from: page.startedAt === null ? page.from : page.to }
    if (page.place === to) return { ...page, to: IN_VIEW, startedAt: now, view: null }
    return page.startedAt === null ? setOff(page, now) : page
  })
  if (isTurnedBack) return moved
  const entering = { box, place: to, from: isIn ? RIGHT : UNDER, to: IN_VIEW, startedAt: null, view: null }
  const at = isIn ? moved.length : moved.findIndex(page => page.view === view)

  return moved.toSpliced(at, 0, entering)
}

/** When the look next draws for the slide, or null while the page rests. */
export function slideNextAt<View>(slide: Slide<View>, now: number): number | null {
  if (slide.some(page => page.startedAt === null)) return now + NEXT_FRAME_MS
  const ends = slide.flatMap(({ view, startedAt }) => (view === null || startedAt === null ? [] : [endOf(startedAt)]))

  return ends.length === 0 ? null : Math.min(...ends)
}

/** Where `page`'s left edge is to be, from the pane's left edge. A page in view stays there before the pane is measured. */
export const leftOf = <View>({ from, to, startedAt }: SlidingPage<View>, width: number): number =>
  (startedAt === null ? from : to) * (Number.isFinite(width) ? width : 0)
