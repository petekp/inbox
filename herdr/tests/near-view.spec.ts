import { expect, test } from 'bun:test'

import type { Block } from '../src/blocks'
import { moveRows } from '../src/motion'
import { NearView, type ListPart } from '../src/near-view'
import { NO_TRACKS } from '../src/tracks'
import { tabBlocks } from '../src/draw'
import { NOW, demoScreen, uiOn } from './fixtures'

const TALL = 50
const SCREEN = 400
const AT_REST = NOW + 60_000

const line = (id: number, text = `line ${id}`): Block => ({
  kind: 'line',
  id: `b${id}`,
  text,
  under: null,
  buttons: [],
  feedback: null,
})
const LINES = Array.from({ length: 100 }, (_, i) => line(i))
const NONE: ReadonlySet<string> = new Set()

type Draw = {
  blocks?: Block[]
  y?: number
  isFirst?: boolean
  isLastTry?: boolean
  wrapsAt?: string
  tracks?: typeof NO_TRACKS
  now?: number
}

function listOf() {
  const near = new NearView()
  let drawnBefore = NONE
  const draw = (d: Draw = {}) => {
    const { blocks = LINES, y = 0, isFirst = false, isLastTry = false, wrapsAt = '300 1', tracks, now = AT_REST } = d
    const items = blocks.map(block => ({ block, above: 0, height: drawnBefore.has(block.id) ? TALL : undefined }))
    const view = { place: 'all', y, height: SCREEN, start: 0, end: 0, wrapsAt } as const
    const rest = tracks ?? moveRows(blocks, NO_TRACKS, NOW, true).tracks
    const parts = near.partsOf(items, view, rest, now, { isFirst, isLastTry })
    const ids = parts.flatMap(p => (p.is === 'block' ? [blocks[p.index]?.id ?? ''] : []))
    drawnBefore = new Set([...drawnBefore, ...ids])
    return { parts, ids }
  }
  const measureAll = () => {
    let draws = 0
    do draw()
    while (near.nextAt !== null && ++draws < 20)
    draw()
    return draws
  }

  return { near, draw, measureAll }
}

const heightOf = (parts: ListPart[]) => parts.reduce((sum, p) => sum + (p.is === 'space' ? p.height : TALL), 0)
const idsIn = (from: number, to: number) => LINES.slice(from, to).map(b => b.id)

test("a page's first draw shows only the blocks in view, and the next draws measure the rest a few at a time", () => {
  const { near, draw, measureAll } = listOf()
  const first = draw({ isFirst: true }).ids
  expect(first).toEqual(idsIn(0, first.length))
  expect(first.length).toBeGreaterThanOrEqual(SCREEN / TALL)
  expect(first.length).toBeLessThan(20)
  expect(near.nextAt).not.toBeNull()
  const second = draw().ids
  expect(second.length).toBeGreaterThan(first.length)
  expect(second.length).toBeLessThan(LINES.length)
  expect(measureAll()).toBeGreaterThan(1)
  expect(near.nextAt).toBeNull()
})

test('a measured list draws the blocks within a screen of the view, and stays as tall wherever it is scrolled', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  const middle = draw({ y: 2_000 })
  expect(middle.ids).toEqual(idsIn(32, 56))
  expect(middle.parts.map(p => p.is).filter(is => is === 'space')).toHaveLength(2)
  for (const y of [0, 130, 2_000, 4_600]) expect(heightOf(draw({ y }).parts)).toBe(LINES.length * TALL)
})

test('a scroll asks for a draw before it reaches the blocks left out', () => {
  const { near, draw, measureAll } = listOf()
  measureAll()
  draw({ y: 2_000 })
  expect([2_000, 2_150, 1_850].map(y => near.isShortAt('all', y, SCREEN))).toEqual([false, false, false])
  expect([2_250, 1_750].map(y => near.isShortAt('all', y, SCREEN))).toEqual([true, true])
  near.forget()
  expect(near.isShortAt('all', 4_600, SCREEN)).toBe(false)
})

test('every block above the view whose words changed is drawn, so all are measured before the rows on screen are placed', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  const blocks = LINES.map((b, i) => (i < 30 ? line(i, 'two lines of new words') : b))
  expect(draw({ blocks, y: 2_000 }).ids).toEqual([...idsIn(0, 30), ...idsIn(32, 56)])
})

test('a block that leaves out of sight keeps its boxes and draws nothing in them', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  const { tracks: was } = moveRows(LINES, NO_TRACKS, NOW, true)
  const { blocks, tracks } = moveRows(LINES.slice(1), was, AT_REST, false)
  const { parts, ids } = draw({ blocks, y: 2_000, tracks })
  expect(ids).toEqual(idsIn(32, 57))
  expect(parts[0]).toEqual({ is: 'box', index: 0, height: TALL })
  expect(draw({ blocks, y: 0, tracks }).ids).toContain('b0')
  expect(draw({ blocks, y: 2_000, tracks, now: AT_REST + 60_000 }).ids).toEqual(idsIn(32, 56))
})

test('blocks that open together draw only the ones that can show near the view', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  const shut = LINES.filter((_, i) => i < 4 || i >= 80)
  const { tracks: was } = moveRows(shut, NO_TRACKS, NOW, true)
  const { blocks, tracks } = moveRows(LINES, was, AT_REST, false)
  const { ids } = draw({ blocks, tracks })
  expect(ids).toEqual(expect.arrayContaining([...idsIn(0, 16), ...idsIn(80, 84)]))
  expect(ids).not.toContain('b40')
})

test('a block that shows is drawn as it leaves with taller ones above it that had only begun to open', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  const without = (from: number, to: number) => LINES.filter((_, i) => i < from || i >= to)
  const first = moveRows(without(0, 64), NO_TRACKS, NOW, true)
  const second = moveRows(without(0, 60), first.tracks, AT_REST, false)
  const third = moveRows(LINES, second.tracks, AT_REST + 700, false)
  const { blocks, tracks } = moveRows(without(0, 64), third.tracks, AT_REST + 720, false)
  expect(draw({ blocks, tracks, now: AT_REST + 720 }).ids).toEqual(expect.arrayContaining(idsIn(60, 70)))
})

test('a row measured while it opened and closed is measured again once it rests', () => {
  const { near, draw, measureAll } = listOf()
  measureAll()
  const closed = tabBlocks(demoScreen(), uiOn('needsYou')).find(
    b => b.kind === 'row' && b.isSelectable && !b.isSelected,
  )
  if (closed?.kind !== 'row') throw new Error('the demo shows no closed row')
  const withRow = (isSelected: boolean) => LINES.map((b, i) => (i === 5 ? { ...closed, isSelected } : b))
  const first = moveRows(withRow(false), NO_TRACKS, NOW, true)
  for (let draws = 0; draws < 3; draws += 1) draw({ blocks: first.blocks, tracks: first.tracks })
  expect(draw({ blocks: first.blocks, tracks: first.tracks, y: 2_000 }).ids).not.toContain(closed.id)
  const opening = moveRows(withRow(true), first.tracks, AT_REST, false)
  draw({ blocks: opening.blocks, tracks: opening.tracks })
  const closing = moveRows(withRow(false), opening.tracks, AT_REST + 50, false)
  const { blocks, tracks } = closing
  for (const ms of [50, 66, 82]) draw({ blocks, tracks, now: AT_REST + ms })
  expect(draw({ blocks, tracks, now: AT_REST + 98, y: 2_000 }).ids).toContain(closed.id)
  near.forget()
  const back = { blocks, tracks, now: AT_REST + 60_000, y: 2_000 }
  expect(draw({ ...back, isFirst: true }).ids).toContain(closed.id)
  expect(draw(back).ids).not.toContain(closed.id)
})

test('a scroll just after blocks close asks for a draw before it reaches the ones left out', () => {
  const { near, draw, measureAll } = listOf()
  measureAll()
  const { tracks: was } = moveRows(LINES, NO_TRACKS, NOW, true)
  const kept = LINES.filter((_, i) => i < 2 || i >= 32)
  const { blocks, tracks } = moveRows(kept, was, AT_REST, false)
  draw({ blocks, tracks })
  expect([0, 250].map(y => near.isShortAt('all', y, SCREEN))).toEqual([false, true])
})

test('blocks that rise into view as the ones above them close are drawn from the first draw of the close', () => {
  const closing = (from: number, to: number, y: number) => {
    const { draw, measureAll } = listOf()
    measureAll()
    const { tracks: was } = moveRows(LINES, NO_TRACKS, NOW, true)
    const kept = LINES.filter((_, i) => i < from || i >= to)
    const { blocks, tracks } = moveRows(kept, was, AT_REST, false)
    return draw({ blocks, y, tracks }).ids
  }
  const inMiddle = closing(10, 40, 300)
  expect(inMiddle).toEqual(expect.arrayContaining(idsIn(40, 44)))
  expect(inMiddle).not.toContain('b99')
  const atEnd = closing(70, 98, 4_600)
  expect(atEnd).toEqual(expect.arrayContaining(idsIn(64, 70)))
  expect(atEnd).not.toContain('b0')
})

test('a new width draws only the blocks in view, then measures the rest a few at a time, those above the view too', () => {
  const { near, draw, measureAll } = listOf()
  measureAll()
  const narrow = { y: 3_000, wrapsAt: '200 1' }
  expect(draw(narrow).ids).toEqual(idsIn(60, 68))
  const counts: number[] = []
  while (near.nextAt !== null && counts.length < 20) counts.push(draw(narrow).ids.length)
  expect(counts.length).toBeGreaterThan(2)
  expect(Math.max(...counts)).toBeLessThan(60)
  expect(near.nextAt).toBeNull()
  expect(draw(narrow).ids).toEqual(idsIn(52, 76))
})

test('a page the person comes back to opens where it was', () => {
  const { draw, measureAll, near } = listOf()
  measureAll()
  near.forget()
  const back = draw({ y: 2_000, isFirst: true })
  expect(back.ids).toEqual(idsIn(40, 48))
  expect(heightOf(back.parts)).toBe(LINES.length * TALL)
})
