import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { opacityOf } from './tab-glide'
import { drawnRows, tabState } from './tab-state'

/** A leaving row kept where it was drawn: the page top it keeps, the offset that keeps it there, and when it lets go. */
type Place = { top: number; offset: number; until: number }

const kept = new Map<HTMLElement, Place>()

/** The vertical move of the row's own transform, such as its fade's slide, so the row keeps it. */
function slideOf(el: HTMLElement): number {
  const transform = getComputedStyle(el).transform
  return transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0
}

export const isKeptInPlace = (el: HTMLElement) => kept.has(el)

function letGo(el: HTMLElement) {
  kept.delete(el)
  el.style.translate = ''
}

/** Lets each kept row that no longer leaves, such as one a draw turned back, go back to its place in the layout. */
export function letGoTurnedBack() {
  for (const el of kept.keys()) if (drawnRows.get(el.dataset.motion ?? '')?.track.state !== 'leaving') letGo(el)
}

/**
 * Keeps each leaving row where it is drawn until its fade ends, so a row the layout carries, such as the lower list's
 * head while the goal's space opens above it, fades where it is. Each frame its `translate` takes back the distance the
 * layout has moved it.
 */
export function keepInPlace(rows: HTMLElement[]) {
  const isIdle = kept.size === 0
  for (const el of rows) {
    if (kept.has(el)) continue
    const top = el.getBoundingClientRect().top + window.scrollY
    kept.set(el, { top, offset: 0, until: performance.now() + LEAVE_FADE_MS })
  }
  if (isIdle && kept.size > 0) requestAnimationFrame(holdPlaces)
}

function holdPlaces(now: number) {
  for (const [el, place] of kept) {
    if (tabState.isDisposed || !el.isConnected || now >= place.until || opacityOf(el) <= 0.01) {
      letGo(el)
      continue
    }
    const layoutTop = el.getBoundingClientRect().top + window.scrollY - place.offset - slideOf(el)
    place.offset = place.top - layoutTop
    el.style.translate = `0 ${place.offset}px`
  }
  if (kept.size > 0) requestAnimationFrame(holdPlaces)
}
