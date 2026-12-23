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
  found,
  goTo,
  later,
  nameOn,
  openedOn,
  pageRow,
  startedAfresh,
} from './agents'
import { allOf, typeIn } from './gpui-stand-in'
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
  measure(panel)
  return panel
}

test('a page opens from the right over the page it came from, and back takes it out the same way', async () => {
  const panel = await measuredOn(LEAD)
  panel.click(nameOn(panel.paint(), WORKER))
  const opens = [panel.paint(), drawAfter(panel, FRAME_MS), drawAfter(panel, SLIDE_MS * 2)].map(lefts)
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
  const backs = [panel.paint(), drawAfter(panel, FRAME_MS), drawAfter(panel, SLIDE_MS * 2)].map(lefts)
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

test('back partway through a slide turns the same two pages round', async () => {
  const panel = await measuredOn(LEAD)
  panel.click(nameOn(panel.paint(), WORKER))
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
  panel.click(nameOn(panel.paint(), WORKER))
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  pressOnTop(panel, panel.paint(), 'back')
  panel.paint()
  const back = drawAfter(panel, FRAME_MS)
  later(SLIDE_MS / 2)
  panel.click(nameOn(back, SAME_ID))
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
  'a session': { title: WORKER.address, open: panel => panel.click(nameOn(panel.paint(), WORKER)) },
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
  const isDrawnOn = (root: Painted) => allOf(pageOf(root, WORKER.address)).some(n => n.text === 'Ship on Friday')
  expect([panel.paint(), drawAfter(panel, FRAME_MS)].map(isDrawnOn)).toEqual([true, true])
  await panel.settle()
  drawAfter(panel, SLIDE_MS * 2)
  panel.click(nameOn(panel.paint(), WORKER))
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  await panel.settle()
  panel.click(buttonOf(panel, pageRow('d13'), 'Reply'))
  expect(panel.panel.input?.state.value()).toBe('Ship on Friday')
})

test('a press on a page that leaves reaches none of its buttons', async () => {
  const panel = await measuredOn(LEAD)
  panel.click(nameOn(panel.paint(), WORKER))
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
  panel.click(nameOn(panel.paint(), WORKER))
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  pressOnTop(panel, panel.paint(), 'back')
  const rows = (root: Painted) => {
    const lead = allOf(root).find(n => /^page \d+$/.test(n.id ?? ''))
    return lead ? allOf(lead).filter(n => n.id?.startsWith('box ')).length : 0
  }
  const starts = rows(panel.paint())
  const slides = rows(drawAfter(panel, FRAME_MS))
  drawAfter(panel, SLIDE_MS * 2)
  expect(slides).toBe(starts)
  expect(rows(drawAfter(panel, FRAME_MS))).toBeGreaterThan(slides)
})

const swaps: Record<string, (panel: Panel) => Promise<void> | void> = {
  'with reduced motion on': panel => {
    panel.panel['reducedMotion'].isOn = true
    panel.click(nameOn(panel.paint(), WORKER))
  },
  'before the pane is measured': panel => {
    panel.panel.paneWidth = Infinity
    panel.click(nameOn(panel.paint(), WORKER))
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
  const motion = new ReducedMotion(async () => {
    const answer = answers[reads++]
    if (answer === undefined) throw new Error('read too often')
    return answer
  })
  const seen: [number, boolean][] = []
  for (const isActive of [true, true, false, false, true, true, false, true, false, true]) {
    const work: Promise<unknown>[] = []
    motion.check(isActive, { spawn: (run: (cx: null) => Promise<unknown>) => work.push(run(null)) } as never)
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
