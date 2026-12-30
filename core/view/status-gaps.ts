import { CHILD_GAP_PT, ITEM_GAP_PT, LIST_GAP_PT } from './layout'
import { statusKeyPlan } from './status-keys'
import type { StatusRow } from './status-page'

/** A Status row that shows its name line alone, with no line or button under it. */
function isOneLineStatusRow(r: StatusRow): boolean {
  if (r.kind === 'ask' || r.kind === 'link') return false
  if (r.kind !== 'subject') return true

  return !r.text && !r.prs?.length && !r.merged && !r.was && statusKeyPlan(r).length === 0
}

/**
 * The gap above each row of a Status list, in points, from the last line of the row above to this row's first line.
 * Null above the first row and on either side of a part, whose space each look draws.
 *
 * Two one-line rows sit `list` apart. A row under a parent sits `child` from the row above when either shows more than
 * its name. A top-level row sits `item` from the item above, a top-level row with the rows under it, when either takes
 * more than one line, so a parent's rows sit closer to each other than to the next item. A fold of work sits `item`
 * under the rows above it, and `list` under a shut fold. Its first row sits `list` under it.
 */
export function statusGaps(rows: StatusRow[]): (number | null)[] {
  return rows.map((r, n) => {
    const prev = rows[n - 1]
    if (prev === undefined || prev.kind === 'part' || r.kind === 'part') return null
    const isPairOneLine = isOneLineStatusRow(prev) && isOneLineStatusRow(r)
    if (r.depth > 0) return isPairOneLine ? LIST_GAP_PT : CHILD_GAP_PT
    if (prev.kind === 'work-fold') return LIST_GAP_PT
    if (r.kind === 'work-fold') return ITEM_GAP_PT
    const itemStart = rows.findLastIndex((p, k) => k < n && p.depth === 0)

    return isPairOneLine && itemStart === n - 1 ? LIST_GAP_PT : ITEM_GAP_PT
  })
}

/** A row's own gap, used where it has no neighbor in its list: `list` for a one-line row, else `item`. */
const ownGap = (isOneLine: boolean): number => (isOneLine ? LIST_GAP_PT : ITEM_GAP_PT)

/**
 * The padding above and below each row, half the gap on each side, or half its own gap where it has no neighbor.
 */
export function statusRowPads(rows: StatusRow[]): { above: number; below: number }[] {
  const gaps = statusGaps(rows)

  return rows.map((r, n) => {
    const own = ownGap(isOneLineStatusRow(r))

    return { above: (gaps[n] ?? own) / 2, below: (gaps[n + 1] ?? own) / 2 }
  })
}
