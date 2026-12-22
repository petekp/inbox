import { foldLabel } from '../../core/view/closed-fold'
import type { Block } from './blocks'
import type { RowMotion } from './block-motion'
import type { Tracked } from './tracks'

const isClosedLine = (b: Block): boolean => b.kind === 'row' && b.id.startsWith('closed ')

/** The lines under an open Closed fold at `at` that still leave, up to the next block that is not one of its lines. */
function leavingUnder(blocks: Block[], at: number, motion: ReadonlyMap<string, RowMotion>): number {
  let leaving = 0
  for (const b of blocks.slice(at + 1)) {
    if (b.kind === 'more') continue
    if (!isClosedLine(b)) break
    if (motion.get(b.id)?.state === 'leaving') leaving++
  }

  return leaving
}

/**
 * `blocks` with each open Closed fold counting the lines its list still draws as they leave, so its count drops once a
 * line has left, never while the line still shows under it. `rows` keeps each fold as drawn, so a draw that starts
 * another move holds the count it showed.
 */
export function countLeavingLines(
  blocks: Block[],
  rows: Map<string, Tracked>,
  motion: ReadonlyMap<string, RowMotion>,
): Block[] {
  return blocks.map((b, at) => {
    if (b.kind !== 'fold' || b.total === undefined || !b.isOpen) return b
    const leaving = leavingUnder(blocks, at, motion)
    if (leaving === 0) return b
    const total = b.total + leaving
    const counted = { ...b, text: foldLabel(total), total }
    const row = rows.get(b.id)
    if (row) rows.set(b.id, { ...row, block: counted })

    return counted
  })
}
