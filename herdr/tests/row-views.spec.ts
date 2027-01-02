import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { opened } from './pane-on'

type Pane = Awaited<ReturnType<typeof opened>>['pane']

const NO_CUTS = { page: 0, prepare: 0, row: 0, pane: 0, shown: 0 }

afterEach(() => setSystemTime())

async function withStuckRow() {
  const { clock, pane } = await opened()
  pane.hasRow = true
  pane.cutsLeft.row = Infinity
  pane.ask()
  await clock.advance(5_000)
  return { clock, pane }
}

const hide = (pane: Pane) => {
  pane.show(false)
  pane.ask()
  pane.sight.looked(false)
}
const cutEveryDraw = (pane: Pane) => void (pane.cutsLeft.pane = Infinity)
const cutEveryDrawLate = (pane: Pane) => void (pane.cutsLeft.shown = Infinity)
const moveTheRow = (pane: Pane) => void (pane.keyOfPage = page => `row moved on page ${page}`)

test.each([
  ['whose every draw is cut off', cutEveryDraw],
  ['that is hidden', hide],
  ['whose every draw is cut off while its row moves', (pane: Pane) => (cutEveryDraw(pane), moveTheRow(pane))],
  [
    'whose every draw is cut off at its end while its row moves',
    (pane: Pane) => (cutEveryDrawLate(pane), moveTheRow(pane)),
  ],
  ['that is hidden while its row moves', (pane: Pane) => (moveTheRow(pane), hide(pane))],
])('a pane %s holds few views, and one a row once it is drawn', async (_, stopDraws) => {
  const { clock, pane } = await withStuckRow()
  stopDraws(pane)
  for (let n = 0; n < 50; n += 1) {
    pane.ask()
    await clock.advance(6_000)
  }
  expect(pane.pages.length).toBeGreaterThan(40)
  expect(pane.liveViews).toBeLessThanOrEqual(3)
  expect(pane.releasedOnScreen).toBe(0)
  pane.cutsLeft = { ...NO_CUTS }
  pane.show(true)
  pane.press()
  await clock.advance(20_000)
  expect(pane.liveViews).toBe(1)
  expect(pane.releasedOnScreen).toBe(0)
})

test('a pane whose first draw of each page is cut off, and its row in the next, holds few views', async () => {
  const { clock, pane } = await withStuckRow()
  for (let n = 0; n < 50; n += 1) {
    pane.cutsLeft.pane = 2
    pane.ask()
    await clock.advance(1_000)
    pane.redraw()
    await clock.advance(5_000)
  }
  expect(pane.liveViews).toBeLessThanOrEqual(3)
  expect(pane.releasedOnScreen).toBe(0)
})

test('a row whose draw was cut off gets a new view with the next page, so Herdr reports its sizes again', async () => {
  const { clock, pane } = await withStuckRow()
  const before = pane.viewsMade
  pane.ask()
  await clock.advance(1_000)
  expect(pane.viewsMade).toBe(before + 1)
  pane.cutsLeft.row = 0
  await clock.advance(20_000)
  expect(pane.liveViews).toBe(1)
  expect(pane.releasedOnScreen).toBe(0)
})
