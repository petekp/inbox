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
  /** When its glide was set off, or null until a draw showed the page at `from`. */
  startedAt: number | null
  /** Whether a draw put the page at `to`, which is when Herdr starts the glide. Until then `startedAt` is a guess. */
  isGliding: boolean
  /** Draws the page as it leaves, or null for the page the person is on. */
  view: View | null
}

/**
 * The pages on the pane, from the lowest up. Herdr runs the `left` transition of each page's box once its target changes,
 * so one draw shows the pages where they start, and the next one where they end, which Herdr glides to. A page is gone
 * once its glide ended. A move during a slide leaves the pages that are still leaving to finish.
 */
export type Slide<View> = readonly SlidingPage<View>[]

/** A move to the page at `to`. It slides unless `turn` or `view`, which draws the page it leaves, is null. */
type PageMove<View> = { to: string; turn: Turn | null; view: View | null }

export const FIRST_PAGE: Slide<never> = [
  { box: 0, place: '', from: IN_VIEW, to: IN_VIEW, startedAt: 0, isGliding: true, view: null },
]

/** A frame for Herdr to start the glide after the draw that sets it off, and one to show its end. */
const endOf = (startedAt: number): number => startedAt + SLIDE_MS + 2 * NEXT_FRAME_MS

/** A clock set back puts `now` before the start of a glide, which then counts as over. */
const isOver = (startedAt: number, now: number): boolean => now < startedAt || now >= endOf(startedAt)

const hasLeft = <View>({ view, startedAt }: SlidingPage<View>, now: number): boolean =>
  view !== null && startedAt !== null && isOver(startedAt, now)

/** The page the person is on. */
export function topOf<View>(slide: Slide<View>): SlidingPage<View> {
  const top = slide.find(page => page.view === null)
  if (top === undefined) throw new Error('no page on top')
  return top
}

/** The pages that show at `now`. */
export const pagesAt = <View>(slide: Slide<View>, now: number): Slide<View> => slide.filter(page => !hasLeft(page, now))

/** Whether the page named `place` is still on its way out at `now`, so a move to it turns it round. */
export const isLeaving = <View>(slide: Slide<View>, place: string, now: number): boolean =>
  pagesAt(slide, now).some(page => page.view !== null && page.place === place)

/** The pages once a draw showed each one where it starts. */
export const setOffAt = <View>(slide: Slide<View>, now: number): Slide<View> =>
  slide.map(page => (page.startedAt === null ? { ...page, startedAt: now } : page))

/** The pages in a draw at `now`, which sets off the glide of each page it is the first to put at `to`. */
export const glidingAt = <View>(slide: Slide<View>, now: number): Slide<View> =>
  slide.map(page => (page.startedAt === null || page.isGliding ? page : { ...page, startedAt: now, isGliding: true }))

/** The pages with no slide, as for a pane nobody sees: the one on top, in view. */
export const atRest = <View>(slide: Slide<View>): Slide<View> => [
  { ...topOf(slide), from: IN_VIEW, to: IN_VIEW, startedAt: 0, isGliding: true },
]

/** The pages after `move` at `now`. A page that shows at once takes the box of the one it replaces, unless that one glides. */
export function movedTo<View>(last: Slide<View>, { to, turn, view }: PageMove<View>, now: number): Slide<View> {
  const pages = setOffAt(pagesAt(last, now), now)
  const newBox = Math.max(...last.map(page => page.box)) + 1
  if (turn === null || view === null) {
    const box = pages.length > 1 ? newBox : topOf(last).box
    return [{ box, place: to, from: IN_VIEW, to: IN_VIEW, startedAt: 0, isGliding: true, view: null }]
  }
  const isIn = turn === 'in'
  const isTurnedBack = isLeaving(last, to, now)
  const leavesTo = isIn ? UNDER : RIGHT
  const turnedBackAt = isTurnedBack ? pages.findIndex(page => page.place === to) : pages.length
  const moved = pages.map((page, at) => {
    if (page.view === null)
      return { ...page, from: isTurnedBack ? leavesTo : page.to, to: leavesTo, startedAt: null, isGliding: false, view }
    if (page.place === to) return { ...page, from: IN_VIEW, to: IN_VIEW, startedAt: null, isGliding: false, view: null }
    const isOverIt = at > turnedBackAt && page.to === UNDER
    return isOverIt ? { ...page, from: leavesTo, to: leavesTo, startedAt: null, isGliding: false } : page
  })
  if (isTurnedBack) return moved
  const entering = {
    box: newBox,
    place: to,
    from: isIn ? RIGHT : UNDER,
    to: IN_VIEW,
    startedAt: null,
    isGliding: false,
    view: null,
  }
  const at = isIn ? moved.length : moved.findIndex(page => page.view === view)

  return moved.toSpliced(at, 0, entering)
}

/** When the next page to leave is gone, which is `now` for one whose glide is over, or null while none leaves. */
export function slideEndsAt<View>(slide: Slide<View>, now: number): number | null {
  const ends = slide.flatMap(({ view, startedAt }) => {
    if (view === null || startedAt === null) return []
    return [isOver(startedAt, now) ? now : endOf(startedAt)]
  })

  return ends.length === 0 ? null : Math.min(...ends)
}

/** Where `page`'s left edge is to be, from the pane's left edge. A page in view stays there before the pane is measured. */
export const leftOf = <View>({ from, to, startedAt }: SlidingPage<View>, width: number): number =>
  (startedAt === null ? from : to) * (Number.isFinite(width) ? width : 0)
