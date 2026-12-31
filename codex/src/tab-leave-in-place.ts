import { LEAVE_FADE_MS, LINE_MOVE_MS } from '../../core/view/row-motion'
import { opacityOf } from './tab-glide'
import { tabState } from './tab-state'

/** A row kept where it was drawn: the page top it keeps, the offset that keeps it there, and its latest let-go time. */
type Place = { top: number; offset: number; until: number }

const kept = new Map<HTMLElement, Place>()

/** How long a row stays kept when nothing else lets it go, such as a fade a later draw cancelled. */
const KEEP_LIMIT_MS = LEAVE_FADE_MS + LINE_MOVE_MS

/** The vertical move of the row's own transform, such as its fade's slide, so the row keeps it. */
function slideOf(el: HTMLElement): number {
  const transform = getComputedStyle(el).transform
  return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0
}

export const isKeptInPlace = (el: HTMLElement) => kept.has(el)

/** How far a kept row is drawn from its place in the layout, so a reading of its box can leave that out. */
export const keptOffset = (el: HTMLElement) => kept.get(el)?.offset ?? 0

/** Lets a kept row go back to its place in the layout. */
export function letGo(el: HTMLElement) {
  kept.delete(el)
  el.style.translate = ''
}

/** Lets every kept row go back. */
export function letAllGo() {
  for (const el of kept.keys()) letGo(el)
}

/**
 * Keeps each row where it is drawn, so a row that fades out while the layout carries it, such as the lower list's head
 * while the goal's space opens above it, fades where it is. Each frame its `translate` takes back the distance the
 * layout has moved it. It lets go once it has faded out, or when `letGo` is called. A row already kept keeps its place.
 */
export function keepInPlace(rows: HTMLElement[]) {
  const isIdle = kept.size === 0
  const until = performance.now() + KEEP_LIMIT_MS
  for (const el of rows) {
    const place = kept.get(el)
    if (place) place.until = until
    else kept.set(el, { top: el.getBoundingClientRect().top + window.scrollY, offset: 0, until })
  }
  if (isIdle && kept.size > 0) requestAnimationFrame(holdPlaces)
}

function holdPlaces(now: number) {
  const reads = [...kept].map(([el, place]) => {
    const isGone = tabState.isDisposed || !el.isConnected || now >= place.until || opacityOf(el) <= 0.01
    const layoutTop = isGone ? 0 : el.getBoundingClientRect().top + window.scrollY - place.offset - slideOf(el)
    return { el, place, layoutTop, isOver: isGone }
  })
  for (const { el, place, layoutTop, isOver } of reads) {
    if (isOver) {
      letGo(el)
      continue
    }
    place.offset = place.top - layoutTop
    el.style.translate = `0 ${place.offset}px`
  }
  if (kept.size > 0) requestAnimationFrame(holdPlaces)
}
