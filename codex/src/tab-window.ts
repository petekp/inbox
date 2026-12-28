import { clearOfFades, listEdges, SCROLL_FADE_PT } from '../../core/view/scroll-fades'
import type { ListEdges } from '../../core/view/scroll-fades'
import { instanceAbort, root } from './tab-state'

type ListWindow = { top: number; bottom: number; edges: ListEdges }

/**
 * The list's window, in the frame's own coordinates: from the tabs, which stay at the top of the page, to its bottom.
 * The page is what scrolls, so the list has scrolled as far as the tabs sit under their place in it.
 */
function listWindow(): ListWindow {
  const page = root.getBoundingClientRect()
  const nav = root.querySelector(':scope > nav')
  const tabs = nav?.getBoundingClientRect()
  const top = tabs?.bottom ?? 0
  const bottom = document.documentElement.clientHeight
  const tabsPlace = nav?.previousElementSibling?.getBoundingClientRect().bottom ?? page.top
  const scrolled = tabs ? tabs.top - tabsPlace : 0

  return { top, bottom, edges: listEdges(scrolled, bottom - top, page.bottom - top + scrolled) }
}

/** The part of the list's window where a row can be read, clear of the fades that show. */
export function readableWindow(): { top: number; bottom: number } {
  const { top, bottom, edges } = listWindow()

  return clearOfFades(top, bottom, edges)
}

/** The space at each edge of the page that a row brought into view stays clear of: the tabs and a fade, and a fade. */
export function revealInsets(): { top: number; bottom: number } {
  const tabsHeight = root.querySelector(':scope > nav')?.getBoundingClientRect().height ?? 0

  return { top: tabsHeight + SCROLL_FADE_PT.top, bottom: SCROLL_FADE_PT.bottom }
}

/** Shows the fade at each edge the list goes on past, and keeps what the browser itself scrolls to clear of both. */
export function noteListEdges(): void {
  const { edges } = listWindow()
  const { classList, style } = document.documentElement
  classList.toggle('rows-above', edges.isAbove)
  classList.toggle('rows-below', edges.isBelow)
  const insets = revealInsets()
  style.scrollPaddingTop = `${insets.top}px`
  style.scrollPaddingBottom = `${insets.bottom}px`
}

/** Notes the list's edges as it scrolls, and as the window or the rows change height. */
export function watchListEdges(): void {
  const options = { passive: true, signal: instanceAbort.signal }
  window.addEventListener('scroll', noteListEdges, options)
  window.addEventListener('resize', noteListEdges, options)
  const sizes = new ResizeObserver(noteListEdges)
  sizes.observe(root)
  instanceAbort.signal.addEventListener('abort', () => sizes.disconnect())
}
