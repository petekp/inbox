import { afterEach, expect, setSystemTime, test } from 'bun:test'

import type { PaneContext } from '../src/paint-context'
import { NOW } from './fixtures'
import { HostTasks } from './host-tasks'
import { opened, paneOn } from './pane-on'

afterEach(() => setSystemTime())

const startsOf = (pane: { pages: { at: number }[] }) => pane.pages.map(p => p.at)

test('a step Herdr cuts off is tried again with no press, and then no more', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = 1
  pane.ask()
  await clock.advance(60_000)
  expect(pane.pages).toEqual([
    { at: 0, isShort: false, isCut: true },
    { at: 650, isShort: true, isCut: false },
  ])
})

test('a pane whose every step is cut off waits longer each time, up to 10 seconds, for as long as it shows', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = Infinity
  pane.ask()
  await clock.advance(41_000)
  expect(startsOf(pane)).toEqual([0, 650, 1_650, 3_650, 9_150, 19_650, 30_150, 40_650])
})

test('a press starts the waits over, and its step waits out the shortest one', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = Infinity
  pane.ask()
  await clock.advance(4_200)
  pane.press()
  await clock.advance(1_000)
  pane.cutsLeft.page = 0
  await clock.advance(20_000)
  expect(startsOf(pane)).toEqual([0, 650, 1_650, 3_650, 4_300, 4_950, 5_950])
})

test('a press during a long wait brings forward the step a changed file set', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = 5
  pane.ask()
  await clock.advance(9_700)
  pane.ask()
  await clock.advance(1_000)
  pane.press()
  await clock.advance(20_000)
  expect(startsOf(pane)).toEqual([0, 650, 1_650, 3_650, 9_150, 10_700])
})

test('a held key starts the waits over once', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = Infinity
  while (clock.now < 41_000) {
    pane.press()
    await clock.advance(33)
  }
  expect(pane.pages.length).toBeLessThan(10)
  pane.cutsLeft.page = 0
  await clock.advance(1_100)
  pane.press()
  await clock.advance(1_000)
  expect(pane.pages.at(-1)).toMatchObject({ isCut: false })
})

test('files that keep changing leave the waits as they are', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = Infinity
  while (clock.now < 41_000) {
    pane.ask()
    await clock.advance(1_000)
  }
  expect(startsOf(pane)).toEqual([0, 650, 1_650, 3_650, 9_150, 19_650, 30_150, 40_650])
})

test('a row that never finishes its draw holds back no later page', async () => {
  const { clock, pane } = await opened()
  pane.hasRow = true
  pane.cutsLeft.row = Infinity
  pane.ask()
  await clock.advance(5_000)
  const before = pane.pages.length
  pane.ask()
  await clock.advance(1_000)
  expect(pane.pages.length).toBeGreaterThan(before)
  await clock.advance(60_000)
  expect(pane.rowDraws.length).toBeLessThan(20)
  pane.cutsLeft.row = 0
  await clock.advance(11_000)
  const drawn = pane.rowDraws.length
  await clock.advance(60_000)
  expect(pane.rowDraws.length).toBe(drawn)
})

test('a page that left out rows after a cut is followed by a longer one after the same wait', async () => {
  const { clock, pane } = await opened()
  pane.leavesOut = true
  pane.cutsLeft.page = 2
  pane.ask()
  await clock.advance(60_000)
  expect(pane.pages.slice(2)).toEqual([
    { at: 1_650, isShort: true, isCut: false },
    { at: 2_150, isShort: false, isCut: false },
  ])
})

test('a press makes the page after a short one a longer one at once', async () => {
  const { clock, pane } = await opened()
  pane.leavesOut = true
  pane.cutsLeft.page = 2
  pane.ask()
  await clock.advance(1_700)
  pane.press()
  await clock.advance(60_000)
  expect(pane.pages.slice(2)).toEqual([
    { at: 1_650, isShort: true, isCut: false },
    { at: 1_700, isShort: false, isCut: false },
  ])
})

test('a cut before the page is worked out leaves the next page whole', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.prepare = 1
  pane.ask()
  await clock.advance(60_000)
  expect(pane.pages).toEqual([{ at: 650, isShort: false, isCut: false }])
})

test('a hidden pane tries nothing, and has all its tries again once it shows', async () => {
  const { clock, pane } = await opened()
  pane.cutsLeft.page = 4
  pane.ask()
  await clock.advance(4_200)
  pane.show(false)
  await clock.advance(30_000 - clock.now)
  expect(startsOf(pane)).toEqual([0, 650, 1_650, 3_650])
  pane.cutsLeft.page = 2
  pane.show(true)
  await clock.advance(60_000)
  expect(startsOf(pane).slice(4)).toEqual([30_000, 30_650, 31_650])
})

test('a hidden pane whose content changes works out a page every 5 seconds, and comes back at rest', async () => {
  const { clock, pane } = await opened()
  pane.drawnPages.length = 0
  pane.show(false)
  pane.ask()
  pane.sight.looked(false)
  await clock.advance(2_000)
  pane.ask()
  await clock.advance(10_000)
  expect(startsOf(pane)).toEqual([1_000, 6_000])
  pane.show(true)
  await clock.advance(1_000)
  pane.ask()
  await clock.advance(1_000)
  expect(pane.drawnPages).toEqual([
    { page: 2, isAtRest: true, isSortedAfresh: true },
    { page: 3, isAtRest: true, isSortedAfresh: true },
    { page: 4, isAtRest: false, isSortedAfresh: false },
  ])
})

test('a pane Herdr has never drawn works out no page while hidden, and its first one once its tab is known', async () => {
  const clock = new HostTasks(false)
  const pane = paneOn(clock)
  pane.isPlaced = false
  pane.show(false)
  await pane.open()
  pane.ask()
  pane.sight.looked(false)
  await clock.advance(20_000)
  expect([pane.sight.isOut, startsOf(pane)]).toEqual([true, []])
  pane.isPlaced = true
  pane.show(true)
  await clock.advance(1_000)
  expect(pane.drawnPages).toEqual([{ page: 1, isAtRest: true, isSortedAfresh: true }])
})

test('a pane closed during a wait leaves no timer and tries no more', async () => {
  const { clock, pane } = await opened()
  const before = clock.outstanding
  pane.cutsLeft.page = 1
  pane.ask()
  await clock.advance(550)
  expect(clock.outstanding).toBe(before + 1)
  pane.steps.close()
  expect(clock.outstanding).toBe(before)
  await clock.advance(60_000)
  expect(startsOf(pane)).toEqual([0])
})

test('a pane closed during a slide leaves no timer for what waits for its end', async () => {
  const { clock, pane } = await opened()
  pane.press()
  await clock.advance(100)
  const before = clock.outstanding
  pane.heldUntil = NOW + 5_000
  pane.ask()
  await clock.advance(50)
  expect(clock.outstanding).toBe(before + 1)
  pane.steps.close()
  expect(clock.outstanding).toBe(before)
})

test('of two panes at once, only the one whose step was cut off tries again', async () => {
  const { clock, pane } = await opened()
  const { pane: other } = await opened(clock)
  pane.cutsLeft.page = 1
  pane.ask()
  other.ask()
  await clock.advance(60_000)
  expect([pane.pages.length, other.pages.length]).toEqual([2, 1])
})

test('a draw works out no page while nothing changes, and one once Herdr tells it something new', async () => {
  const { clock, pane } = await opened()
  pane.redraw()
  await clock.advance(1_000)
  expect(startsOf(pane)).toEqual([])
  pane.facts = 'another terminal has the keys'
  pane.redraw()
  await clock.advance(1_000)
  expect(startsOf(pane)).toEqual([1_000])
})

test('a page that moves is followed by the next one at the time it names, with no input', async () => {
  const { clock, pane } = await opened()
  pane.nextAt = NOW + 16
  pane.ask()
  await clock.advance(1_000)
  expect(startsOf(pane)).toEqual([0, 16])
})

test('a row whose draw Herdr stops is drawn again without working out its page again', async () => {
  const { clock, pane } = await opened()
  pane.hasRow = true
  pane.cutsLeft.row = 1
  pane.ask()
  await clock.advance(60_000)
  expect([startsOf(pane), pane.rowDraws]).toEqual([[0], [0, 200]])
})

test('the events of one draw share the step after them, which starts once each has run', async () => {
  const { clock, pane } = await opened()
  const came: string[] = []
  const event = (name: string) => (cx: PaneContext) => {
    came.push(name)
    cx.notify()
    void Promise.resolve().then(() => came.push(`${name} answered, page ${pane.pages.length}`))
  }
  pane.steps.hand(event('mouse down'))
  pane.steps.hand(event('click'))
  await clock.advance(1_000)
  expect(came).toEqual(['mouse down', 'click', 'mouse down answered, page 0', 'click answered, page 0'])
  expect(pane.pages).toHaveLength(1)
})

test('a first page that takes long is whole in one call while Herdr checks the mod', async () => {
  const pane = paneOn(new HostTasks(false))
  pane.isChecking = true
  pane.partMs = [120, 120]
  const opening = pane.open()
  expect(pane.calls).toEqual(['page', 'part at 0', 'part at 120'])
  await opening
})

test('a page that takes long lets a key in between its parts, and a quick one takes one call', async () => {
  const { clock, pane } = await opened()
  pane.calls.length = 0
  pane.partMs = [120, 120, 120]
  pane.keyAt(10, () => undefined)
  pane.ask()
  await clock.advance(1_000)
  expect(pane.calls.filter(call => call !== 'key')).toEqual([
    'page',
    'part at 0',
    'part at 120',
    'part at 240',
    'shown',
  ])
  expect(pane.calls.indexOf('key')).toBeLessThan(pane.calls.indexOf('part at 240'))
  pane.calls.length = 0
  pane.partMs = [2, 2, 2]
  pane.keyAt(1, () => undefined)
  pane.ask()
  await clock.advance(1_000)
  expect(pane.calls.indexOf('key')).toBeGreaterThan(pane.calls.indexOf('part at 1004'))
})

test('a press between two parts of a page starts it anew, and a scroll lets it go on', async () => {
  const { clock, pane } = await opened()
  pane.partMs = [120, 120, 120]
  pane.keyAt(10, pane.ask)
  pane.ask()
  await clock.advance(1_000)
  expect(startsOf(pane)).toEqual([0, 240])
  expect(pane.calls.slice(-5)).toEqual(['page', 'part at 240', 'part at 360', 'part at 480', 'shown'])
  pane.pages.length = 0
  pane.keyAt(10, pane.scroll)
  pane.ask()
  await clock.advance(1_000)
  expect(startsOf(pane)).toEqual([1_000, 1_360])
})

test('a page for a press that a change drops half made is worked out anew before a slide ends', async () => {
  const { clock, pane } = await opened()
  pane.heldUntil = NOW + 5_000
  pane.partMs = [120, 120, 120]
  pane.keyAt(10, pane.ask)
  pane.press()
  await clock.advance(1_000)
  expect(startsOf(pane)).toEqual([0, 240])
  expect(pane.calls.at(-1)).toBe('shown')
})

test('what a press started shows before a slide ends, whichever timer of the pane starts it', async () => {
  const { clock, pane } = await opened()
  pane.press()
  await clock.advance(100)
  pane.pages.length = 0
  pane.heldUntil = NOW + 5_000
  pane.ask()
  await clock.advance(100)
  expect(startsOf(pane)).toEqual([])
  pane.steps.hand(own => own.notify())
  pane.startHanded()
  await clock.advance(100)
  expect(startsOf(pane)).toEqual([200])
})

test('a scroll between two parts of a page that sorts afresh after a return starts it anew in the order on screen', async () => {
  const { clock, pane } = await opened()
  pane.show(false)
  pane.ask()
  pane.sight.looked(false)
  await clock.advance(10_000)
  pane.drawnPages.length = 0
  pane.partMs = [120, 120, 120]
  pane.show(true)
  pane.keyAt(10, () => pane.steps.acted())
  await clock.advance(1_000)
  const [, next] = pane.drawnPages
  expect(next).toMatchObject({ isAtRest: true, isSortedAfresh: false })
})

test('changes that never stop drop two half-made pages at most before one shows', async () => {
  const { clock, pane } = await opened()
  pane.calls.length = 0
  pane.partMs = [120, 120, 120]
  for (let ms = 10; ms < 2_000; ms += 10) pane.keyAt(ms, pane.ask)
  pane.ask()
  await clock.advance(3_000)
  const tillShown = pane.calls.slice(0, pane.calls.indexOf('shown'))
  expect(tillShown.filter(call => call === 'page')).toHaveLength(3)
})

test('a page Herdr stops in its one call is followed by one worked out in parts', async () => {
  const { clock, pane } = await opened()
  pane.partMs = [120, 120, 120]
  pane.cutsLeft.page = 1
  pane.keyAt(10, pane.ask)
  pane.keyAt(130, pane.ask)
  pane.keyAt(1_380, () => undefined)
  pane.ask()
  await clock.advance(5_000)
  expect(startsOf(pane)).toEqual([0, 240, 360, 1_370])
  expect(pane.calls.lastIndexOf('key')).toBeLessThan(pane.calls.indexOf('part at 1610'))
})

test('a page cut off in a later part is worked out anew', async () => {
  const { clock, pane } = await opened()
  pane.partMs = [120, 120]
  pane.cutsLeft.page = 1
  pane.ask()
  await clock.advance(60_000)
  expect(pane.pages.map(page => page.isShort)).toEqual([false, true])
})

test('a scroll at rest picks rows again with no page worked out', async () => {
  const { clock, pane } = await opened()
  Object.assign(pane, { isAtRest: true, hasRow: true })
  pane.ask()
  await clock.advance(1_000)
  pane.calls.length = 0
  pane.scroll()
  await clock.advance(1_000)
  expect(pane.calls).toEqual(['rows picked again', 'shown'])
  pane.scroll()
  pane.ask()
  await clock.advance(1_000)
  expect(pane.calls.slice(2)).toEqual(['page', 'shown'])
})

test('what the rows on screen show goes only once a page has drawn every row anew', async () => {
  const { clock, pane } = await opened()
  Object.assign(pane, { isAtRest: true, hasRow: true })
  pane.ask()
  await clock.advance(1_000)
  pane.calls.length = 0
  pane.steps.releaseOnceDrawn({ release: () => pane.calls.push('let go') })
  pane.scroll()
  await clock.advance(1_000)
  expect(pane.calls).toEqual(['rows picked again', 'shown'])
  pane.cutsLeft.row = 1
  pane.ask()
  await clock.advance(1_000)
  expect(pane.calls.slice(2)).toEqual(['page', 'shown', 'let go'])
})
