import type { FoldKind } from '../../types'

export const CLOSED_SHOWN = 3

/**
 * How many more Closed lines each Show earlier press lists. A dismissed row stays in the list for the rest of the
 * session, so the list grows without bound, and one press draws at most this many more lines.
 */
const CLOSED_PAGE = 30

/** The Closed lines a fold lists: the newest CLOSED_SHOWN, and CLOSED_PAGE more for each Show earlier press. */
export function closedShown<T extends { id: string }>(
  closed: readonly T[],
  drawnSettled: ReadonlySet<string>,
  earlierPresses = 0,
): T[] {
  return closed.filter(d => !drawnSettled.has(d.id)).slice(0, CLOSED_SHOWN + CLOSED_PAGE * earlierPresses)
}

/** How many times the person pressed Show earlier under `kind`'s Closed list. `closedAll` holds one entry per press. */
export const earlierPresses = (closedAll: readonly FoldKind[], kind: FoldKind): number =>
  closedAll.filter(k => k === kind).length

export function closedTotal(closed: { id: string }[], drawnSettled: ReadonlySet<string>): number {
  return closed.filter(d => !drawnSettled.has(d.id)).length
}

export function foldLabel(total: number): string {
  return `${total} closed`
}

/** The button under a Closed list that lists its next `page` lines, or null when the list shows every line. */
export function earlierLabel(total: number, shown: number, page = CLOSED_PAGE): string | null {
  return total > shown ? `Show ${Math.min(total - shown, page)} earlier` : null
}
