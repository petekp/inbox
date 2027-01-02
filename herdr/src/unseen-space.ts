import type { HEIGHT_SPRING } from '../../core/view/springs'
import { LINE_PT } from '../../core/view/layout'
import { EDGE, END_SPACE } from './paint-theme'
import type { ListItem, ListPart } from './near-view'

/** A spring that comes to rest within a frame. The box keeps its element, so a move that turns back starts from there. */
export const AT_ONCE_SPRING: typeof HEIGHT_SPRING = { response: 1, damping: 1, epsilon: 0.5 }

/** The part of the list in the window. Lengths are the ones the look sets, at zoom 1. */
type Window = { y: number; height: number }

type Span = { top: number; bottom: number }

/** The share of an emptied window that closes at once, so a row or two shows there whole past the edge fades. */
const EMPTY_SHARE = 1 / 4

/**
 * Chooses the leaving blocks whose space closes at once instead of on its spring: those outside the window, since no one
 * sees their space move. All of a tall section's space shuts together, so on the spring the window would stay empty until
 * most of what is above and below it had closed. The space in the window still glides, so the rows around it slide in.
 *
 * Space above the window holds the rows in it in place, so it closes at once only when no row in the window stays, or
 * when the list is scrolled to its end, which holds them there too.
 */
export class UnseenSpace {
  private window: Window | null = null
  /** Where each block was in the last draw, and how tall the list was. */
  private spans = new Map<string, Span>()
  private listEnd = 0
  private leftOut = new Set<string>()
  private shut = new Set<string>()
  private atOnce = new Set<string>()

  /** Takes where the list is scrolled, or null when that is not known. */
  look(window: Window | null): void {
    this.window = window !== null && window.height > 0 ? window : null
  }

  /** Takes the leaving blocks whose space is `shut` in this draw. */
  close(shut: ReadonlySet<string>): void {
    const starting = [...shut].filter(id => !this.shut.has(id))
    const kept = [...this.atOnce].filter(id => shut.has(id))
    this.atOnce = new Set([...kept, ...this.unseenOf(starting, shut)])
    this.shut = new Set(shut)
  }

  /** Whether the space of the shut block `id` closes at once. */
  isAtOnce(id: string): boolean {
    return this.atOnce.has(id)
  }

  /** Notes where a draw put each block, whose space is none once it is shut. */
  drew(items: readonly ListItem[], parts: readonly ListPart[]): void {
    this.spans = new Map()
    this.leftOut = new Set(parts.flatMap(part => (part.is === 'space' ? part.ids : [])))
    let y = EDGE
    for (const part of parts) {
      const item = part.is === 'space' ? undefined : items[part.index]
      const ids = part.is === 'space' ? part.ids : item ? [item.block.id] : []
      const height = part.is === 'block' ? (item?.height ?? 0) : part.height
      const isShut = ids.every(id => this.shut.has(id))
      const top = y + (item?.above ?? 0)
      y = isShut ? y : top + height
      for (const id of ids) this.spans.set(id, { top, bottom: y })
    }
    this.listEnd = y + END_SPACE
  }

  /**
   * Whether a line of block `id` shows between the edge fades with the list scrolled to `window` and every block at its
   * height at rest. Any of it counts in a window too low for a line there.
   */
  isInWindow(id: string, { y, height }: Window): boolean {
    const span = this.leftOut.has(id) ? undefined : this.spans.get(id)
    if (span === undefined) return false
    const isRoomForLine = height - EDGE - END_SPACE >= LINE_PT
    const [from, to] = isRoomForLine ? [y + EDGE, y + height - END_SPACE] : [y, y + height]
    const seen = Math.min(span.bottom, to) - Math.max(span.top, from)

    return isRoomForLine ? seen >= Math.min(LINE_PT, span.bottom - span.top) : seen > 0
  }

  /** Where the last draw had block `id` come to rest, or undefined for one it did not have. */
  spanOf(id: string): Readonly<Span> | undefined {
    return this.spans.get(id)
  }

  /** Whether block `id` starts above or below the lines of `window` that show between the edge fades, or 'in' it. */
  sideOf(id: string, { y, height }: Window): 'above' | 'in' | 'below' {
    const span = this.spans.get(id)
    if (span === undefined || height === 0) return 'in'
    if (span.bottom <= y + EDGE) return 'above'
    return span.top >= y + height - END_SPACE ? 'below' : 'in'
  }

  private unseenOf(starting: readonly string[], shut: ReadonlySet<string>): string[] {
    if (this.window === null || starting.length === 0) return []
    const from = this.window.y
    const to = from + this.window.height
    const isRowKeptInWindow = [...this.spans].some(
      ([id, { top, bottom }]) => !shut.has(id) && bottom > from + EDGE && top < to - END_SPACE,
    )
    const isAtEnd = this.listEnd - to < 1
    const closesAbove = isRowKeptInWindow ? (isAtEnd ? from : -Infinity) : from + this.window.height * EMPTY_SHARE

    return starting.filter(id => {
      const span = this.spans.get(id)
      return span !== undefined && (span.bottom <= closesAbove || span.top >= to)
    })
  }
}
