import { expect, test } from 'bun:test'

import { PaneWidth } from '../src/pane-width'
import type { PaneWidthApp } from '../src/pane-width'
import { HostTasks } from './host-tasks'

const KEY = 'inbox.paneWidth'
const SETTLED_MS = 2_000

function appWith(kept?: unknown) {
  const tasks = new HostTasks(false)
  const w = {
    shared: new Map<string, unknown>(kept === undefined ? [] : [[KEY, kept]]),
    resizes: [] as Record<string, unknown>[],
    panes: [
      { pane: 'p-agent', tab: 'tab1', zoomed: false },
      { pane: 'p-inbox', tab: 'tab1', zoomed: false },
      { pane: 'p-other', tab: 'tab2', zoomed: false },
    ],
    ownPane: 'p-inbox' as string | undefined,
    zoom: 1,
    layout: { sidebar: 240 },
    isChecking: false,
    windowWidth: 1600,
  }
  const app: PaneWidthApp = {
    panes: () => w.panes,
    settings: () => ({ zoom: w.zoom }),
    layout: () => w.layout,
    shared: key => w.shared.get(key),
    setShared: (key, value) => w.shared.set(key, value),
    run: (name, args) => {
      if (name === 'pane.resize') w.resizes.push(args)
    },
  }
  const open = () => {
    const panel = new PaneWidth(
      app,
      () => w.ownPane,
      () => w.isChecking,
    )
    return {
      close: () => panel.close(),
      report: (width: number) => {
        panel.windowWidth = w.windowWidth
        panel.measured(width, tasks.clock())
      },
      track: async () => {
        panel.tracked({ spawn: body => tasks.spawn(null, body) })
        await Promise.resolve()
      },
      settleAt: async (width: number) => {
        panel.windowWidth = w.windowWidth
        panel.measured(width, tasks.clock())
        await tasks.advance(SETTLED_MS)
      },
    }
  }

  return { w, tasks, open, kept: () => w.shared.get(KEY) }
}

const setZoomed = (w: ReturnType<typeof appWith>['w'], zoomed: boolean) => {
  w.panes = w.panes.map(p => (p.pane === 'p-inbox' ? { ...p, zoomed } : p))
}

test('the width a drag settles at is kept, and the next panel is moved to it', async () => {
  const { w, tasks, open, kept } = appWith()
  const first = open()
  await first.settleAt(692)
  expect(kept()).toBeUndefined()
  first.report(750)
  await tasks.advance(100)
  first.report(892)
  expect(kept()).toBeUndefined()
  await tasks.advance(SETTLED_MS)
  expect(kept()).toBe(892)
  expect(w.resizes).toEqual([])

  w.ownPane = 'p-next'
  w.panes = w.panes.map(p => (p.pane === 'p-inbox' ? { ...p, pane: 'p-next' } : p))
  const next = open()
  await next.settleAt(692)
  await next.settleAt(892)
  expect(w.resizes).toEqual([{ pane: 'p-next', direction: 'left', px: 200 }])
  expect(kept()).toBe(892)
})

test('a new panel wider than the kept width shrinks to it', async () => {
  const { w, open } = appWith(300)
  await open().settleAt(500)
  expect(w.resizes).toEqual([{ pane: 'p-inbox', direction: 'right', px: 200 }])
})

test('a new panel within 8 px of the kept width stays as split and leaves the kept width as it is', async () => {
  const { w, open, kept } = appWith(500)
  await open().settleAt(504)
  expect(w.resizes).toEqual([])
  expect(kept()).toBe(500)
})

test('a new panel in a narrow window leaves the terminal 240 px and the kept width as it is, until a drag', async () => {
  const { w, open, kept } = appWith(900)
  w.windowWidth = 800
  const panel = open()
  await panel.settleAt(400)
  expect(w.resizes).toEqual([{ pane: 'p-inbox', direction: 'left', px: 160 }])
  await panel.settleAt(560)
  expect(kept()).toBe(900)
  await panel.settleAt(480)
  expect(kept()).toBe(480)
})

test('the first drag of a panel Herdr did not resize at all is kept', async () => {
  const { open, kept } = appWith(900)
  const panel = open()
  await panel.settleAt(640)
  await panel.settleAt(560)
  expect(kept()).toBe(560)
})

test('a change under 8 px, as the last step of a sidebar closing, is not kept, and small drags add up to one', async () => {
  const { open, kept } = appWith(500)
  const panel = open()
  await panel.settleAt(500)
  await panel.settleAt(505)
  expect(kept()).toBe(500)
  await panel.settleAt(510)
  expect(kept()).toBe(510)
})

test('a panel that loads again, as after a restart, keeps the width Herdr restored', async () => {
  const { w, open, kept } = appWith(600)
  await open().settleAt(500)
  w.resizes.length = 0
  const reloaded = open()
  await reloaded.settleAt(420)
  expect(w.resizes).toEqual([])
  expect(kept()).toBe(600)
  await reloaded.settleAt(460)
  expect(kept()).toBe(460)
})

test('a new panel with no room to spare beside it stays as split', async () => {
  const { w, open, kept } = appWith(700)
  await open().settleAt(239.5)
  expect(w.resizes).toEqual([])
  expect(kept()).toBe(700)
})

test('zooming the panel and back leaves the kept width as it is', async () => {
  const { w, open, kept } = appWith(500)
  const panel = open()
  await panel.settleAt(500)
  setZoomed(w, true)
  await panel.settleAt(1400)
  setZoomed(w, false)
  await panel.settleAt(500)
  expect(kept()).toBe(500)
  await panel.settleAt(620)
  expect(kept()).toBe(620)
})

test('a panel alone in its tab is not resized, and neither it nor its later split changes the kept width', async () => {
  const { w, open, kept } = appWith(500)
  const both = w.panes
  w.panes = both.filter(p => p.pane !== 'p-agent')
  const panel = open()
  await panel.settleAt(1400)
  w.panes = both
  await panel.settleAt(700)
  expect(w.resizes).toEqual([])
  expect(kept()).toBe(500)
})

test.each<[string, (w: ReturnType<typeof appWith>['w']) => void]>([
  ['the window', w => (w.windowWidth = 1200)],
  ['the app zoom', w => (w.zoom = 1.25)],
  ['the sidebar', w => (w.layout = { sidebar: 60 })],
  ['another pane in the tab', w => (w.panes = [...w.panes, { pane: 'p-new', tab: 'tab1', zoomed: false }])],
])(
  'a width that changes with %s leaves the kept width as it is, and a drag after it is kept',
  async (_what, change) => {
    const { w, open, kept } = appWith(500)
    const panel = open()
    await panel.settleAt(500)
    change(w)
    await panel.settleAt(400)
    expect(kept()).toBe(500)
    await panel.settleAt(450)
    expect(kept()).toBe(Math.round(450 / w.zoom))
  },
)

test('widths are kept and resized at zoom 1', async () => {
  const { w, open, kept } = appWith(500)
  w.zoom = 2
  const panel = open()
  await panel.settleAt(800)
  expect(w.resizes).toEqual([{ pane: 'p-inbox', direction: 'left', px: 100 }])
  await panel.settleAt(1000)
  await panel.settleAt(1100)
  expect(kept()).toBe(550)
})

test('a panel whose pane is not known at its first width is moved once it is', async () => {
  const { w, tasks, open, kept } = appWith(600)
  w.ownPane = undefined
  const panel = open()
  panel.report(450)
  w.ownPane = 'p-inbox'
  await tasks.advance(SETTLED_MS)
  expect(w.resizes).toEqual([{ pane: 'p-inbox', direction: 'left', px: 150 }])
  expect(kept()).toBe(600)
})

test('a panel whose pane is not known until its width has settled is moved once, when it is', async () => {
  const { w, open } = appWith(600)
  w.ownPane = undefined
  const panel = open()
  await panel.settleAt(450)
  await panel.track()
  expect(w.resizes).toEqual([])
  w.ownPane = 'p-inbox'
  await panel.track()
  await panel.track()
  expect(w.resizes).toEqual([{ pane: 'p-inbox', direction: 'left', px: 150 }])
})

test.each([Number.NaN, 0, -20, '600', null])('a stored width of %p resizes nothing', async stored => {
  const { w, open } = appWith(stored)
  await open().settleAt(450)
  expect(w.resizes).toEqual([])
})

test('a hidden panel, measured at no width, changes nothing', async () => {
  const { w, open, kept } = appWith(400)
  const panel = open()
  await panel.settleAt(400)
  await panel.settleAt(0)
  await panel.settleAt(400)
  expect(w.resizes).toEqual([])
  expect(kept()).toBe(400)
})

test('a check of the mod resizes no pane and writes no width', async () => {
  const { w, open, kept } = appWith(600)
  w.isChecking = true
  const panel = open()
  await panel.settleAt(450)
  await panel.settleAt(500)
  expect(w.resizes).toEqual([])
  expect(kept()).toBe(600)
})

test('a closed panel writes no width', async () => {
  const { tasks, open, kept } = appWith(500)
  const panel = open()
  await panel.settleAt(500)
  panel.report(700)
  panel.close()
  await tasks.advance(SETTLED_MS)
  expect(kept()).toBe(500)
})
