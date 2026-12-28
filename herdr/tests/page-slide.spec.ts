import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { ReducedMotion } from '../src/reduced-motion'
import { SLIDE_MS } from '../src/slide'
import {
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  buttonOf,
  changedWhileHidden,
  found,
  goTo,
  later,
  openFromAsk,
  openedOn,
  pageRow,
  startedAfresh,
  selectAsk,
  toAll,
} from './agents'
import { allOf, hostTasks, typeIn } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

const WIDTH = 400
const FRAME_MS = 20

beforeEach(startedAfresh)

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')

function pagesOn(root: Painted) {
  return allOf(root)
    .filter(n => /^page \d+$/.test(n.id ?? ''))
    .map(page => {
      const title = allOf(page).find(n => n.id === 'page-title')
      if (title === undefined) throw new Error('a page has no title')
      return { box: page.id, title: textOf(title), left: page.style.left }
    })
}

const lefts = (root: Painted) => pagesOn(root).map(({ title, left }) => [title, left])

const drawAfter = (panel: Panel, ms: number) => {
  later(ms)
  return panel.paint()
}

const pressOnTop = (panel: Panel, root: Painted, id: string) => {
  const target = allOf(root).findLast(n => n.id === id)
  if (target === undefined) throw new Error(`${id} is not drawn`)
  panel.click(target)
}

function measure(panel: Panel) {
  panel.measure(n => ({ width: WIDTH, height: n.id === 'inbox-list' ? 2_000 : 8 }))
  drawAfter(panel, SLIDE_MS * 2)
}

async function measuredOn(at: typeof LEAD): Promise<Panel> {
  const panel = await openedOn(at)
  if (at === LEAD) selectAsk(panel, WORKER)
  measure(panel)
  return panel
}

test('a page opens from the right over the page it came from, and back takes it out the same way', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  const opens = [panel.drawOnce(), drawAfter(panel, FRAME_MS), drawAfter(panel, SLIDE_MS * 2)].map(lefts)
  expect(opens).toEqual([
    [
      [LEAD.address, 0],
      [WORKER.address, WIDTH],
    ],
    [
      [LEAD.address, -WIDTH / 4],
      [WORKER.address, 0],
    ],
    [[WORKER.address, 0]],
  ])
  pressOnTop(panel, panel.paint(), 'back')
  const backs = [panel.drawOnce(), drawAfter(panel, FRAME_MS), drawAfter(panel, SLIDE_MS * 2)].map(lefts)
  expect(backs).toEqual([
    [
      [LEAD.address, -WIDTH / 4],
      [WORKER.address, 0],
    ],
    [
      [LEAD.address, 0],
      [WORKER.address, WIDTH],
    ],
    [[LEAD.address, 0]],
  ])
})

test("All's button opens the terminal's page from the right, and a press on All over a level takes it out the same way", async () => {
  const panel = await openedOn(WORKER)
  toAll(panel)
  measure(panel)
  pressOnTop(panel, panel.paint(), 'page-here')
  const opens = [panel.drawOnce(), drawAfter(panel, FRAME_MS), drawAfter(panel, SLIDE_MS * 2)].map(lefts)
  pressOnTop(panel, panel.paint(), 'back to all')
  const backs = [panel.drawOnce(), drawAfter(panel, FRAME_MS), drawAfter(panel, SLIDE_MS * 2)].map(lefts)
  const atRest = [
    ['All sessions', 0],
    [WORKER.address, WIDTH],
  ]
  const covered = [
    ['All sessions', -WIDTH / 4],
    [WORKER.address, 0],
  ]
  expect(opens).toEqual([atRest, covered, [[WORKER.address, 0]]])
  expect(backs).toEqual([covered, atRest, [['All sessions', 0]]])
})

test('back partway through a slide turns the same two pages round', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  panel.paint()
  const partway = drawAfter(panel, FRAME_MS)
  const boxes = pagesOn(partway).map(page => page.box)
  later(SLIDE_MS / 2)
  pressOnTop(panel, panel.paint(), 'back')
  const turned = pagesOn(panel.paint())
  expect(turned).toEqual([
    { box: boxes[0] ?? null, title: LEAD.address, left: 0 },
    { box: boxes[1] ?? null, title: WORKER.address, left: WIDTH },
  ])
  expect(lefts(drawAfter(panel, SLIDE_MS * 2))).toEqual([[LEAD.address, 0]])
})

test('a page opened while another slides out comes in over it, and the other still leaves', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  pressOnTop(panel, panel.paint(), 'back')
  panel.paint()
  drawAfter(panel, FRAME_MS)
  later(SLIDE_MS / 2)
  openFromAsk(panel, SAME_ID)
  panel.paint()
  expect(lefts(drawAfter(panel, FRAME_MS))).toEqual([
    [LEAD.address, -WIDTH / 4],
    [WORKER.address, WIDTH],
    [SAME_ID.address, 0],
  ])
  expect(lefts(drawAfter(panel, SLIDE_MS * 2))).toEqual([[SAME_ID.address, 0]])
})

const pageOf = (root: Painted, name: string): Painted => {
  const { box } = pagesOn(root).find(({ title }) => title === name) ?? {}
  if (box == null) throw new Error(`${name} is not on the pane`)
  return found(root, box)
}

const listOf = (page: Painted) => {
  const { scroll } = found(page, 'inbox-list')
  if (scroll === null) throw new Error('the list takes no scroll')
  return scroll
}

const reopened: Record<string, { title: string; open: (panel: Panel) => void }> = {
  'a session': { title: WORKER.address, open: panel => openFromAsk(panel, WORKER) },
  Help: { title: 'Help', open: panel => panel.click(found(pageOf(panel.paint(), LEAD.address), 'help')) },
}

for (const [what, { title, open }] of Object.entries(reopened)) {
  test(`${what} opened again while it slides out stays scrolled, and one opened after it left starts at its top`, async () => {
    const panel = await measuredOn(LEAD)
    open(panel)
    panel.paint()
    listOf(pageOf(drawAfter(panel, SLIDE_MS * 2), title)).y = 500
    pressOnTop(panel, panel.paint(), 'back')
    panel.paint()
    drawAfter(panel, FRAME_MS)
    open(panel)
    expect(listOf(pageOf(panel.paint(), title)).y).toBe(500)
    drawAfter(panel, SLIDE_MS * 2)
    pressOnTop(panel, panel.paint(), 'back')
    panel.paint()
    drawAfter(panel, FRAME_MS)
    drawAfter(panel, SLIDE_MS * 2)
    open(panel)
    expect(listOf(pageOf(panel.paint(), title)).y).toBe(0)
  })
}

test('a page leaves with the reply typed on it, and still has the draft when it comes back', async () => {
  const panel = await openedOn(WORKER)
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  const { input } = panel.panel
  if (input === null) throw new Error('no reply is open')
  panel.paint()
  typeIn(input.state, 'Ship on Friday')
  measure(panel)
  pressOnTop(panel, panel.paint(), 'back')
  const isDrawnOn = (root: Painted) =>
    allOf(pageOf(root, WORKER.address)).some(n => n.field !== null && n.field === (input.state as unknown))
  expect([panel.drawOnce(), drawAfter(panel, FRAME_MS)].map(isDrawnOn)).toEqual([true, true])
  await panel.settle()
  drawAfter(panel, SLIDE_MS * 2)
  openFromAsk(panel, WORKER)
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  await panel.settle()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('Ship on Friday')
})

test('a page turned back to partway keeps the height of its own list', async () => {
  const panel = await measuredOn(LEAD)
  const { cx } = panel
  const height = panel.panel.drawn.listHeight
  panel.click(found(pageOf(panel.paint(), LEAD.address), 'help'))
  panel.paint()
  const root = drawAfter(panel, FRAME_MS)
  found(pageOf(root, 'Help'), 'inbox-list').onSize?.({ width: WIDTH, height: 2_060 }, cx)
  const onHelp = panel.panel.drawn.listHeight
  pressOnTop(panel, panel.paint(), 'back')
  drawAfter(panel, FRAME_MS)
  expect([height, onHelp, panel.panel.drawn.listHeight]).toEqual([2_000, 2_060, 2_000])
})

test('a press on a page that leaves reaches none of its buttons', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  panel.paint()
  const root = drawAfter(panel, FRAME_MS)
  const isPressStopped = (name: string) => {
    const cx = { isStopped: false, stop_propagation: () => void (cx.isStopped = true) }
    pageOf(root, name)
      .kids.at(-1)
      ?.mouseDown?.({}, cx as never)
    return cx.isStopped
  }
  expect([LEAD.address, WORKER.address].map(isPressStopped)).toEqual([true, false])
})

test('a slide draws only the rows in view, and the rest once it ends', async () => {
  const panel = await measuredOn(LEAD)
  const list = allOf(panel.paint()).find(n => n.id === 'inbox-list')
  Object.assign(list?.scroll ?? {}, { viewport: 100, content: 6_000 })
  panel.panel.scroll?.read()
  panel.click(found(pageOf(panel.paint(), LEAD.address), 'help'))
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  pressOnTop(panel, panel.paint(), 'back')
  const rows = (root: Painted) => {
    const lead = allOf(root).find(n => /^page \d+$/.test(n.id ?? ''))
    return lead ? allOf(lead).filter(n => n.id?.startsWith('box ')).length : 0
  }
  const waited = (ms: number) => {
    later(ms)
    hostTasks().runWaiting(ms)
    panel.drawAsked()
    return rows(panel.drawAsked())
  }
  const starts = rows(panel.drawOnce())
  const slides = waited(FRAME_MS)
  expect(slides).toBe(starts)
  expect(waited(SLIDE_MS * 2)).toBeGreaterThan(slides)
})

test('a pane that nobody sees ends a slide, and none plays as it comes back', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  let onReturn: unknown = null
  await changedWhileHidden(
    panel,
    () => {},
    () => (onReturn = lefts(panel.drawOnce())),
  )
  expect(onReturn).toEqual([[WORKER.address, 0]])
})

test('a slide whose first draw Herdr stops starts with the next draw, from its start', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  const { leaving } = panel.panel.steps.onScreen ?? {}
  if (leaving === undefined) throw new Error('no page is on screen')
  const { els } = leaving
  leaving.els = () => {
    throw new Error('interrupted')
  }
  expect(() => panel.drawOnce()).toThrow('interrupted')
  leaving.els = els
  later(SLIDE_MS * 2)
  expect([panel.drawOnce(), drawAfter(panel, FRAME_MS)].map(lefts)).toEqual([
    [
      [LEAD.address, 0],
      [WORKER.address, WIDTH],
    ],
    [
      [LEAD.address, -WIDTH / 4],
      [WORKER.address, 0],
    ],
  ])
})

test('no row of the page that leaves is drawn again as it slides', async () => {
  const panel = await measuredOn(LEAD)
  openFromAsk(panel, WORKER)
  panel.drawOnce()
  const { shows } = panel.panel.steps as unknown as { shows: Map<string, unknown> }
  const left = new Set(panel.panel.steps.onScreen?.rows.map(row => row.key).filter(key => key.startsWith('page 0 ')))
  const drawn = [...shows].filter(([key]) => left.has(key))
  hostTasks().runNext()
  later(FRAME_MS)
  hostTasks().runWaiting(FRAME_MS)
  panel.drawAsked()
  expect(drawn.length).toBeGreaterThan(1)
  expect([...shows].filter(([key]) => left.has(key))).toEqual(drawn)
})

const swaps: Record<string, (panel: Panel) => Promise<void> | void> = {
  'with reduced motion on': panel => {
    panel.panel.reducedMotion.isOn = true
    openFromAsk(panel, WORKER)
  },
  'before the pane is measured': panel => {
    panel.panel.paneWidth = Infinity
    openFromAsk(panel, WORKER)
  },
  'when the person goes to its terminal': panel => goTo(panel, WORKER),
}

for (const [when, move] of Object.entries(swaps)) {
  test(`another page shows at once ${when}`, async () => {
    const panel = await measuredOn(LEAD)
    await move(panel)
    expect(lefts(panel.paint())).toEqual([[WORKER.address, 0]])
  })
}

test("macOS's reduced motion setting is read at the start and when Herdr's window gets focus back, and a failed read keeps it", async () => {
  const answers = [
    { code: 1, stdout: '', stderr: 'does not exist' },
    { code: 0, stdout: '1\n', stderr: '' },
    { code: 127, stdout: '', stderr: 'timed out' },
    { code: 0, stdout: '0\n', stderr: '' },
  ]
  let reads = 0
  let isActive = true
  const motion = new ReducedMotion(
    async () => {
      const answer = answers[reads++]
      if (answer === undefined) throw new Error('read too often')
      return answer
    },
    { window: () => ({ active: isActive }) },
  )
  const seen: [number, boolean][] = []
  for (isActive of [true, true, false, false, true, true, false, true, false, true]) {
    const work: Promise<unknown>[] = []
    motion.check({ spawn: (run: (cx: null) => Promise<unknown>) => work.push(run(null)) } as never)
    await Promise.all(work)
    seen.push([reads, motion.isOn])
  }
  expect(seen).toEqual([
    [1, false],
    [1, false],
    [1, false],
    [1, false],
    [2, true],
    [2, true],
    [2, true],
    [3, true],
    [3, true],
    [4, false],
  ])
})
