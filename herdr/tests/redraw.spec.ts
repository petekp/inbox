import './gpui-stand-in'
import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { HERDR_FORMAT } from '../../core/remote/herdr'
import { NEXT_FRAME_MS } from '../src/block-glide'
import { HERE, LEAD, WORKER, fileOf, found, pathOf, reread, terminalOf, toAll } from './agents'
import { NOW } from './fixtures'
import {
  allOf,
  copyPlace,
  elements,
  openPanel,
  sessionFiles,
  setExtraTerminals,
  standInWindow,
  type Painted,
} from './gpui-stand-in'
import { HostTasks } from './host-tasks'

const { viewport_size: windowSize } = standInWindow

afterEach(() => {
  standInWindow.viewport_size = windowSize
  elements.stopAt = Infinity
})

type StopPlace = 'reads which session to show' | 'paints'

async function openOn(clock: HostTasks, place: StopPlace = 'paints') {
  setSystemTime(new Date(NOW))
  const panel = await openPanel()
  await panel.settle()
  panel.paint()
  let stopsLeft = 0
  const draws: { at: number; isFinished: boolean }[] = []
  const stopIn = (at: StopPlace) => {
    if (at !== place || stopsLeft === 0) return
    stopsLeft -= 1
    throw new Error('interrupted')
  }
  let isHidden = false
  const draw = () => {
    if (isHidden) return
    setSystemTime(new Date(NOW + clock.now))
    const drawn = { at: clock.now, isFinished: false }
    draws.push(drawn)
    copyPlace.shared.get = () => stopIn('reads which session to show')
    standInWindow.viewport_size = () => {
      stopIn('paints')
      return windowSize()
    }
    try {
      panel.paint()
      drawn.isFinished = true
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'interrupted') throw error
    }
  }
  panel.cx.notify = draw
  panel.cx.timer.after = (ms, fn) =>
    clock.after(panel.cx, ms, cx => {
      setSystemTime(new Date(NOW + clock.now))
      fn(cx)
    })
  draw()
  await clock.advance(0)
  draws.length = 0

  return {
    panel,
    draws,
    draw,
    hide: (to: boolean) => {
      isHidden = to
    },
    stopNext: (count: number) => {
      stopsLeft = count
    },
  }
}

const textIn = (root: Painted) =>
  allOf(root)
    .map(n => n.text ?? '')
    .join(' ')
const stopped = (at: number) => ({ at, isFinished: false })
const finished = (at: number) => ({ at, isFinished: true })

for (const place of ['reads which session to show', 'paints'] as const) {
  test(`a draw Herdr stops while it ${place} is drawn again with no press, and then no more`, async () => {
    const clock = new HostTasks(false)
    const pane = await openOn(clock, place)
    pane.stopNext(1)
    pane.draw()
    await clock.advance(10_000)
    expect(pane.draws).toEqual([stopped(0), finished(150)])
  })
}

test('a page that only shows a message is drawn once, since no draw of it was stopped', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  sessionFiles.set(pathOf(HERE), JSON.stringify({ format: HERDR_FORMAT + 1 }))
  await reread(pane.panel)
  expect(textIn(pane.panel.paint())).toContain('Update the inbox')
  await clock.advance(1_000)
  pane.draws.length = 0
  pane.draw()
  await clock.advance(10_000)
  expect(pane.draws).toEqual([finished(1_000)])
})

async function longListOn(clock: HostTasks) {
  const pane = await openOn(clock)
  const { panel, draws, draw } = pane
  const others = [LEAD, WORKER]
  for (const a of others) sessionFiles.set(pathOf(a), fileOf(a, NOW))
  setExtraTerminals(others.map(a => terminalOf(a)))
  panel.paint()
  await panel.settle()
  toAll(panel)
  await panel.settle()
  const at = { viewport: 60, content: 100_000 }
  const scroll = found(panel.paint(), 'inbox-list').scroll ?? {}
  Object.assign(scroll, at)
  panel.panel.scroll?.read()
  draw()
  await clock.advance(100)
  const sizes: number[] = []
  const { paint } = panel
  panel.paint = () => {
    elements.made = 0
    try {
      return paint()
    } finally {
      sizes.push(elements.made)
    }
  }
  pane.stopNext(1)
  draw()
  await clock.advance(200)
  const [, short = 0, wide = 0] = sizes
  expect(wide).toBeGreaterThan(short)
  draws.length = 0
  sizes.length = 0
  const lookCheck = () => {
    if (panel.panel.scroll?.read().isDue) draw()
  }
  const wait = async (seconds: number) => {
    for (let s = 0; s < seconds; s++) {
      await clock.advance(1_000)
      lookCheck()
    }
  }

  return { ...pane, scroll, sizes, short, wide, wait, lookCheck, stopWider: () => (elements.stopAt = short + 1) }
}

test('a list whose wider draw is always stopped rests on the rows in view, with no error left over them', async () => {
  const { draws, draw, sizes, short, wait, stopWider } = await longListOn(new HostTasks(false))
  stopWider()
  draw()
  await wait(10)
  expect([draws.filter(d => !d.isFinished).length, draws.at(-1)?.isFinished, sizes.at(-1)]).toEqual([4, true, short])
  const rested = draws.length
  draw()
  await wait(10)
  expect(draws.slice(rested).map(d => d.isFinished)).toEqual([true])
})

test('a list at rest after its last try tries the wider draw again as soon as it scrolls', async () => {
  const clock = new HostTasks(false)
  const { draws, draw, scroll, sizes, short, wide, wait, lookCheck, stopWider } = await longListOn(clock)
  stopWider()
  draw()
  const stops = () => draws.filter(d => !d.isFinished).length
  for (let i = 0; i < 100 && (stops() < 4 || !draws.at(-1)?.isFinished); i++) await clock.advance(50)
  expect([stops(), sizes.at(-1)]).toEqual([4, short])
  elements.stopAt = Infinity
  Object.assign(scroll, { y: 30 })
  lookCheck()
  await wait(1)
  expect(sizes.at(-1)).toBeGreaterThanOrEqual(wide)
})

test('a short draw and the wider one after it use up one try, so a list drawn in time at last shows every row', async () => {
  const clock = new HostTasks(false)
  const { draws, draw, sizes, wide, wait, stopWider } = await longListOn(clock)
  stopWider()
  draw()
  await clock.advance(1_000)
  expect(draws.filter(d => !d.isFinished).length).toBe(3)
  elements.stopAt = Infinity
  await wait(2)
  expect([draws.at(-1)?.isFinished, sizes.at(-1)]).toEqual([true, wide])
})

test('a second stopped draw in a row waits longer before the next, and a finished one starts the waits over', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  pane.stopNext(2)
  pane.draw()
  await clock.advance(1_000)
  expect(pane.draws).toEqual([stopped(0), stopped(150), finished(650)])
  pane.stopNext(1)
  pane.draw()
  await clock.advance(9_000)
  expect(pane.draws.slice(3)).toEqual([stopped(1_000), finished(1_150)])
})

test('a pane whose every draw is stopped tries four more times, and as many again after a press', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  pane.stopNext(Infinity)
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws).toEqual([0, 150, 650, 2_150, 3_650].map(stopped))
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws.slice(5)).toEqual([60_000, 60_150, 60_650, 62_150, 63_650].map(stopped))
  pane.stopNext(0)
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws.slice(10)).toEqual([finished(120_000)])
})

test('draws a move asks for while Herdr stops each of them leave the pane its tries, which start after the last of them', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  const moveDraws = [0, 70, 140, 210, 280]
  pane.stopNext(moveDraws.length)
  for (const at of moveDraws) {
    await clock.advance(at - clock.now)
    pane.draw()
  }
  await clock.advance(10_000)
  expect(pane.draws).toEqual([...moveDraws.map(stopped), finished(430)])
})

test('a draw a press asks for during the wait takes the place of the one that waits', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  pane.stopNext(1)
  pane.draw()
  await clock.advance(100)
  pane.draw()
  await clock.advance(10_000)
  expect(pane.draws).toEqual([stopped(0), finished(100)])
})

test('a pane closed during the wait leaves no timer and draws no more', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  const outBefore = clock.outstanding
  pane.stopNext(1)
  pane.draw()
  expect(clock.outstanding).toBe(outBefore + 1)
  await pane.panel.panel.close()
  expect(clock.outstanding).toBe(outBefore)
  await clock.advance(10_000)
  expect(pane.draws).toEqual([stopped(0)])
})

test('of two panes at once, only the one whose draw was stopped draws again', async () => {
  const clock = new HostTasks(false)
  const one = await openOn(clock)
  const other = await openOn(clock)
  one.stopNext(2)
  one.draw()
  await clock.advance(100)
  other.draw()
  await clock.advance(10_000)
  expect(one.draws).toEqual([stopped(0), stopped(150), finished(650)])
  expect(other.draws).toEqual([finished(100)])
})

test('a pane hidden when its next try came due has all its tries again once it shows', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  pane.stopNext(4)
  pane.draw()
  pane.hide(true)
  await clock.advance(5_000)
  pane.hide(false)
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws).toEqual([stopped(0), stopped(5_000), stopped(5_150), stopped(5_650), finished(7_150)])
})

test('a row clicked open is drawn again in the next frame with no more input, so its move starts', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  const row = allOf(pane.panel.paint()).find(n => n.id === 'row d13')
  if (!row) throw new Error('d13 is not drawn')
  pane.panel.click(row)
  await clock.advance(NEXT_FRAME_MS)
  expect(pane.draws).toEqual([finished(0), finished(NEXT_FRAME_MS)])
})
