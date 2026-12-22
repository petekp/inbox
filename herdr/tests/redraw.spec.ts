import './gpui-stand-in'
import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { HERDR_FORMAT } from '../../core/remote/herdr'
import { NEXT_FRAME_MS } from '../src/block-glide'
import { HERE, LEAD, WORKER, fileOf, found, pathOf, reread, terminalOf, toAll } from './agents'
import { NOW } from './fixtures'
import {
  allOf,
  copyPlace,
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

test('a pane that finishes only the short draw after a stopped one gives up too, and keeps its rows', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  const { panel, draws } = pane
  const others = [LEAD, WORKER]
  for (const a of others) sessionFiles.set(pathOf(a), fileOf(a, NOW))
  setExtraTerminals(others.map(a => terminalOf(a)))
  panel.paint()
  await panel.settle()
  toAll(panel)
  await panel.settle()
  Object.assign(found(panel.paint(), 'inbox-list').scroll ?? {}, { viewport: 60, content: 100_000 })
  panel.panel.scroll?.read()
  pane.draw()
  await clock.advance(10_000)
  draws.length = 0
  const onScreen: Painted[] = []
  const { paint } = panel
  panel.paint = () => {
    const isAfterStop = draws.at(-2)?.isFinished === false
    pane.stopNext(isAfterStop ? 0 : 1)
    const root = paint()
    onScreen.push(root)
    return root
  }
  pane.draw()
  await clock.advance(60_000)
  const stops = draws.filter(d => !d.isFinished).length
  const rows = onScreen.map(root => allOf(root).filter(n => n.id?.startsWith('row ')).length)

  expect([stops, draws.at(-1)?.isFinished]).toEqual([3, false])
  expect(Math.min(...rows)).toBeGreaterThan(0)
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

test('a pane whose every draw is stopped tries three more times, and as many again after a press', async () => {
  const clock = new HostTasks(false)
  const pane = await openOn(clock)
  pane.stopNext(Infinity)
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws).toEqual([0, 150, 650, 2_150].map(stopped))
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws.slice(4)).toEqual([60_000, 60_150, 60_650, 62_150].map(stopped))
  pane.stopNext(0)
  pane.draw()
  await clock.advance(60_000)
  expect(pane.draws.slice(8)).toEqual([finished(120_000)])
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
