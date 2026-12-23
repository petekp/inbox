import { expect, test } from 'bun:test'

import type { Block, RowBlock } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { Heights, restId, titleId } from '../src/heights'
import { moveRows } from '../src/motion'
import { NO_TRACKS } from '../src/tracks'
import { NOW, demoScreen, uiOn } from './fixtures'

const BETWEEN_DRAWS_MS = 5_000
const DRAWS_TO_REST = 4

const closedRowOf = (blocks: Block[]): RowBlock => {
  const row = blocks.find((b): b is RowBlock => b.kind === 'row' && !b.isSelected && b.settled === null)
  if (!row) throw new Error('the demo shows no closed row')
  return row
}

function listAtRest(blocks: Block[], heights: Heights) {
  let last = moveRows(blocks, NO_TRACKS, NOW, true, false, heights)
  let now = NOW
  const draw = (next: Block[] = blocks, afterMs = BETWEEN_DRAWS_MS) => {
    now += afterMs
    heights.startDraw()
    last = moveRows(structuredClone(next), last.tracks, now, false, false, heights)
    return last
  }
  for (let draws = 0; draws < DRAWS_TO_REST; draws += 1) draw()

  return draw
}

test('a row at rest keeps the sizes measured for it through draws that change nothing, and moves to a new one', () => {
  const blocks = tabBlocks(demoScreen(), uiOn('needsYou'))
  const { id } = closedRowOf(blocks)
  const heights = new Heights()
  const draw = listAtRest(blocks, heights)
  heights.measure(titleId(id), { width: 300, height: 40 }, 1)
  heights.measure(restId(id), { width: 300, height: 20 }, 1)
  for (let draws = 0; draws < 2 * DRAWS_TO_REST; draws += 1) draw()
  expect(heights.get(titleId(id))).toBe(40)
  heights.measure(restId(id), { width: 300, height: 60 }, 1)
  expect(draw().tracks.rows.get(id)?.restSpace?.to).toBe(60)
})

test('an open Closed fold at rest counts a line that leaves from the draw after the leave starts, until it has gone', () => {
  const row = closedRowOf(tabBlocks(demoScreen(), uiOn('needsYou')))
  const lines = ['closed 1', 'closed 2'].map(id => ({ ...row, id }))
  const foldOf = (total: number): Block => ({
    kind: 'fold',
    id: 'fold',
    depth: 0,
    text: `Closed · ${total}`,
    isOpen: true,
    change: { toggleFold: 'closed' },
    total,
  })
  const draw = listAtRest([foldOf(9), ...lines], new Heights())
  const without = [foldOf(9), ...lines.slice(1)]
  const totalIn = (drawn: Block[]) => drawn.flatMap(b => (b.kind === 'fold' ? [b.total] : []))
  expect([draw(without, 16), draw(without, 16), draw(without), draw(without)].map(d => totalIn(d.blocks))).toEqual([
    [9],
    [10],
    [9],
    [9],
  ])
})
