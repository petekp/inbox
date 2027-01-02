import { expect, test } from 'bun:test'

import { LINE_PT, ROW_PAD_PT } from '../../core/view/layout'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import type { Block } from '../src/blocks'
import { moveRows } from './move-rows'
import { NearView, type ListPart } from '../src/near-view'
import { NO_TRACKS } from '../src/tracks'
import { tabBlocks } from '../src/draw'
import { NOW, demoScreen, uiOn } from './fixtures'

const TALL = 50
const SCREEN = 400
const AT_REST = NOW + 60_000
const DRAWS_TO_SETTLE = 2

const line = (id: number, text = `line ${id}`): Block => ({
  kind: 'line',
  id: `b${id}`,
  text,
  under: null,
  buttons: [],
  feedback: null,
})
const LINES = Array.from({ length: 100 }, (_, i) => line(i))

type Draw = {
  blocks?: Block[]
  y?: number
  aim?: string
  isFirst?: boolean
  wrapsAt?: string
  tracks?: typeof NO_TRACKS
  now?: number
  panelLeftOutOf?: string
}

function listOf() {
  const near = new NearView()
  const drawsOf = new Map<string, number>()
  let drawnBefore: ReadonlySet<string> = new Set()
  let hasNewSizes = false
  const draw = (d: Draw = {}) => {
    const {
      blocks = LINES,
      y = 0,
      aim = null,
      isFirst = false,
      wrapsAt = '300 1',
      tracks,
      now = AT_REST,
      panelLeftOutOf,
    } = d
    const items = blocks.map(block => {
      const draws = drawsOf.get(`${block.id} ${wrapsAt}`) ?? 0
      return {
        block,
        above: 0,
        height: drawnBefore.has(block.id) ? TALL : undefined,
        isSettled: draws > DRAWS_TO_SETTLE,
        isPanelLeftOut: block.id === panelLeftOutOf,
      }
    })
    const view = { place: 'all', y, height: SCREEN, start: 0, end: 0, aim, wrapsAt } as const
    const rest = tracks ?? moveRows(blocks, NO_TRACKS, NOW, true).tracks
    const parts = near.partsOf(items, { ...view, restsAt: null }, rest, now, isFirst)
    const ids = parts.flatMap(p => (p.is === 'block' ? [blocks[p.index]?.id ?? ''] : []))
    drawnBefore = new Set([...drawnBefore, ...ids])
    const keys = ids.map(id => `${id} ${wrapsAt}`)
    hasNewSizes = keys.some(key => (drawsOf.get(key) ?? 0) < DRAWS_TO_SETTLE)
    for (const key of keys) drawsOf.set(key, (drawsOf.get(key) ?? 0) + 1)
    return { parts, ids }
  }
  const measureAll = (d: Draw = {}) => {
    const counts: number[] = []
    do counts.push(draw(d).ids.length)
    while ((near.nextAt !== null || hasNewSizes) && counts.length < 40)
    return counts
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
  expect(measureAll().length).toBeGreaterThan(1)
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

test('a draw that scrolls to a block out of view draws the blocks around it', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  expect(draw({ aim: 'b60' }).ids).toEqual(draw({ y: 61 * TALL - SCREEN }).ids)
  expect(draw({ y: 4_000, aim: 'b20' }).ids).toEqual(draw({ y: 20 * TALL }).ids)
  expect(draw({ y: 2_000, aim: 'b42' }).ids).toEqual(draw({ y: 2_000 }).ids)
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

test('a list that stays where it was asks for a draw when the last one drew only around the block to scroll to', () => {
  const { near, draw, measureAll } = listOf()
  measureAll()
  draw({ y: 4_000, aim: 'b20' })
  expect([4_000, 20 * TALL].map(y => near.isShortAt('all', y, SCREEN))).toEqual([true, false])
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

test('blocks that opened out of sight stay left out as their glide ends', () => {
  const { draw, measureAll } = listOf()
  measureAll()
  const shut = LINES.filter((_, i) => i < 4 || i >= 80)
  let { tracks } = moveRows(shut, NO_TRACKS, NOW, true)
  const drawnAt: number[] = []
  for (let ms = 0; ms < 2 * HEIGHT_SETTLE_MS; ms += 8) {
    const moved = moveRows(LINES, tracks, AT_REST + ms, false)
    tracks = moved.tracks
    if (draw({ blocks: moved.blocks, tracks, now: AT_REST + ms }).ids.includes('b40')) drawnAt.push(ms)
  }
  expect(drawnAt).toEqual([])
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

test('a row that closes stays drawn out of view, and asks for no draws but those of its glide', () => {
  const { near, draw, measureAll } = listOf()
  measureAll()
  const closed = tabBlocks(demoScreen(), uiOn('needsYou')).find(
    b => b.kind === 'row' && b.isSelectable && !b.isSelected,
  )
  if (closed?.kind !== 'row') throw new Error('the demo shows no closed row')
  const withRow = (isSelected: boolean) => LINES.map((b, i) => (i === 5 ? { ...closed, isSelected } : b))
  const open = moveRows(withRow(true), NO_TRACKS, NOW, true)
  for (let draws = 0; draws < 4; draws += 1) draw({ blocks: open.blocks, tracks: open.tracks })
  const { blocks, tracks } = moveRows(withRow(false), open.tracks, AT_REST, false)
  const far = { blocks, tracks, y: 2_000, panelLeftOutOf: closed.id }
  for (const ms of [0, 16, 32, 48]) draw({ ...far, now: AT_REST + ms })
  expect(draw({ ...far, now: AT_REST + 64 }).ids).toContain(closed.id)
  expect(near.nextAt).toBeNull()
  draw({ ...far, now: AT_REST + 60_000 })
  expect(near.nextAt).not.toBeNull()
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
  const counts = measureAll(narrow)
  expect(counts.length).toBeGreaterThan(2)
  expect(Math.max(...counts)).toBeLessThan(40)
  expect(near.nextAt).toBeNull()
  expect(draw(narrow).ids).toEqual(idsIn(52, 76))
})

test('a page left as soon as its blocks have settled opens again on the blocks in view alone', () => {
  const { draw, near, measureAll } = listOf()
  measureAll({ y: 4_600 })
  near.forget()
  expect(draw({ y: 4_600, isFirst: true }).ids).toEqual(idsIn(92, 100))
})

test('a page the person comes back to opens where it was', () => {
  const { draw, measureAll, near } = listOf()
  measureAll()
  near.forget()
  const back = draw({ y: 2_000, isFirst: true })
  expect(back.ids).toEqual(idsIn(40, 48))
  expect(heightOf(back.parts)).toBe(LINES.length * TALL)
})

test('a page the person comes back to fills the view when tall blocks of it have become short', () => {
  const { draw, measureAll, near } = listOf()
  measureAll()
  near.forget()
  const blocks = LINES.map((b, i) => (i < 6 ? line(i, 'short') : b))
  const { ids } = draw({ blocks, isFirst: true })
  const shortest = ids.length * TALL - 6 * (TALL - LINE_PT - 2 * ROW_PAD_PT)
  expect(shortest).toBeGreaterThanOrEqual(SCREEN)
  expect(ids.length).toBeLessThan(20)
})
