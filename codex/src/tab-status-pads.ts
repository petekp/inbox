import { padsWithoutLeaving } from '../../core/view/leave-hold'
import { ITEM_GAP_PT, LIST_GAP_PT } from '../../core/view/layout'
import { statusRowPads } from '../../core/view/status-gaps'
import type { StatusRow } from '../../core/view/status-page'
import { isLeavingLine } from './tab-line-steps'
import type { StatusListRow } from './tab-status-steps'

type Pad = { above: number; below: number }

/** A row's padding as the Status CSS reads it. */
export type RowPad = Record<string, string>

const px = (pt: number) => `${pt}px`

/** `statusRowPads` tells a fold by its kind, so every fold passes as the one whose id its type takes. */
const spacedRow = (r: StatusListRow): StatusRow => (r.kind === 'work-fold' ? { ...r, id: 'more-open-work' } : r)

/**
 * Each row's padding in points, half the gap `statusGaps` sets on each side, once the rows that leave have gone. With
 * `isAboveFold`, the last row that stays sits `item` above the fold that follows the list, as `statusGaps` sets it.
 */
export function listPads(rows: StatusListRow[], motionOf: (id: string) => string, isAboveFold = false): Pad[] {
  const isLeaving = isLeavingLine(motionOf)
  const pads = padsWithoutLeaving(rows, isLeaving, list => statusRowPads(list.map(spacedRow)))
  const lastStaying = rows.findLastIndex(r => !isLeaving(r))

  return pads.map((p, n) => (isAboveFold && n === lastStaying ? { ...p, below: ITEM_GAP_PT - LIST_GAP_PT / 2 } : p))
}

/** The padding under the last row that stays, or 0 with none. */
export const lastPadBelow = (rows: StatusListRow[], pads: Pad[], motionOf: (id: string) => string): number => {
  const isLeaving = isLeavingLine(motionOf)

  return pads[rows.findLastIndex(r => !isLeaving(r))]?.below ?? 0
}

/**
 * `pads` as the CSS reads them. A part also gets the padding of the rows beside it, which the space above and below
 * its rule counts. Those are the nearest rows that stay, so the part's space takes its new size as a row beside it
 * starts to leave.
 */
export function rowPads(rows: StatusListRow[], pads: Pad[], motionOf: (id: string) => string): RowPad[] {
  const isLeaving = isLeavingLine(motionOf)
  const nearest = (n: number, step: number) => {
    let k = n + step
    for (let row = rows[k]; row !== undefined && isLeaving(row); row = rows[k]) k += step
    return pads[k]
  }

  return pads.map((p, n) => {
    const own = { '--status-row-pad': px(p.above), '--status-row-pad-below': px(p.below) }
    if (rows[n]?.kind !== 'part') return own
    const above = nearest(n, -1)
    const below = nearest(n, 1)

    return {
      ...own,
      ...(above ? { '--row-above-pad': px(above.below) } : {}),
      ...(below ? { '--row-below-pad': px(below.above) } : {}),
    }
  })
}
