import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { ReducedMotion } from '../src/reduced-motion'
import { SLIDE_MS } from '../src/slide'
import {
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  buttonOf,
  changedWhileHidden,
  fileOf,
  found,
  goTo,
  later,
  nameOn,
  now,
  openedOn,
  pageRow,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  toAll,
  writeAsks,
} from './agents'
import { allOf, hostTasks, sessionFiles, typeIn, writtenFiles } from './gpui-stand-in'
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
  hostTasks().runWaiting(ms)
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

test('a page slides its whole way however late Herdr draws the start of its glide', async () => {
  const panel = await measuredOn(LEAD)
  panel.click(nameOn(panel.paint(), WORKER))
  panel.drawOnce()
  const isSlidingAfter = (ms: number) => lefts(drawAfter(panel, ms)).length > 1
  expect([isSlidingAfter(100), isSlidingAfter(SLIDE_MS), isSlidingAfter(FRAME_MS * 3)]).toEqual([true, true, false])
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
  const isDrawnOn = (root: Painted) =>
    allOf(pageOf(root, WORKER.address)).some(n => n.field !== null && n.field === (input.state as unknown))
  expect([panel.drawOnce(), drawAfter(panel, FRAME_MS)].map(isDrawnOn)).toEqual([true, true])
  await panel.settle()
  drawAfter(panel, SLIDE_MS * 2)
  panel.click(nameOn(panel.paint(), WORKER))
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

const ASK = scopedRow(WORKER, 'd12')

async function slidingToAll(doOnPage = async (_panel: Panel) => {}): Promise<Panel> {
  const panel = await measuredOn(LEAD)
  toAll(panel)
  measure(panel)
  panel.click(nameOn(panel.paint(), WORKER))
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  await panel.settle()
  await doOnPage(panel)
  pressOnTop(panel, panel.paint(), 'back')
  panel.paint()
  drawAfter(panel, FRAME_MS)
  return panel
}

const isSliding = (root: Painted) => pagesOn(root).length > 1

const isAskOn = (root: Painted) => allOf(root).some(n => n.id === ASK)

async function changedInSlide(panel: Panel) {
  const list = found(pageOf(panel.drawOnce(), 'All sessions'), 'inbox-list')
  list.onSize?.({ width: WIDTH, height: 1_960 }, panel.cx)
  await writeAsks(panel, WORKER, false)
}

test('what the person did not do waits for the slide to end, and then shows', async () => {
  const panel = await slidingToAll()
  const { heights } = panel.panel.drawn
  await changedInSlide(panel)
  const slides = [FRAME_MS, FRAME_MS, FRAME_MS].map(ms => drawAfter(panel, ms))
  expect(slides.map(root => [isSliding(root), isAskOn(root)])).toEqual(slides.map(() => [true, true]))
  expect(panel.panel.drawn.heights).toBe(heights)
  later(SLIDE_MS)
  hostTasks().runWaiting(SLIDE_MS)
  panel.drawAsked()
  expect([isSliding(panel.drawAsked()), panel.panel.drawn.listHeight]).toEqual([false, 1_960])
  expect(isAskOn(drawAfter(panel, 60_000))).toBe(false)
})

const ROW_HEIGHT = 44

async function backToMeasuredAll(change = (_panel: Panel) => {}): Promise<Panel> {
  const panel = await measuredOn(LEAD)
  toAll(panel)
  for (let draws = 0; draws < 6; draws += 1) {
    panel.measure(n => ({ width: WIDTH, height: n.id === 'inbox-list' ? 1_900 : ROW_HEIGHT }))
    drawAfter(panel, SLIDE_MS * 2)
  }
  panel.click(nameOn(panel.paint(), WORKER))
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  await panel.settle()
  measure(panel)
  change(panel)
  pressOnTop(panel, panel.drawOnce(), 'back')
  panel.drawAsked()
  return panel
}

test('All comes back at the sizes it had, and measuring them again changes nothing', async () => {
  const panel = await backToMeasuredAll()
  const { drawn } = panel.panel
  expect([drawn.listHeight, drawn.heights.get(ASK.replace(/^row/, 'title'))]).toEqual([1_900, ROW_HEIGHT])
  const page = pageOf(panel.drawOnce(), 'All sessions')
  for (const n of allOf(page))
    n.onSize?.({ width: WIDTH, height: n.id === 'inbox-list' ? 1_900 : ROW_HEIGHT }, panel.cx)
  expect(panel.panel.drawn.heights.newlySized.size).toBe(0)
})

const unlikeBefore: Record<string, (panel: Panel) => void> = {
  'when the pane is another width by then': ({ panel }) => void (panel.paneWidth = WIDTH / 2),
  'when the app is at another zoom by then': ({ panel }) =>
    void panel.drawn.heights.measure('a box', { width: WIDTH, height: ROW_HEIGHT }, 1.5),
  'when it swaps in with no slide': ({ panel }) => void (panel.reducedMotion.isOn = true),
}

for (const [when, change] of Object.entries(unlikeBefore)) {
  test(`All comes back with no sizes ${when}`, async () => {
    const panel = await backToMeasuredAll(change)
    expect(panel.panel.drawn.heights.get(ASK.replace(/^row/, 'title'))).toBeUndefined()
  })
}

const doneInSlide: Record<string, { act: (panel: Panel) => void; shows: (panel: Panel) => unknown }> = {
  'a key': {
    act: panel => panel.press('j'),
    shows: panel => panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)?.id,
  },
  'a press on a row': {
    act: panel => panel.click(found(panel.drawOnce(), ASK)),
    shows: panel => allOf(found(panel.drawOnce(), ASK)).some(n => n.label === 'Reply'),
  },
  'the answer to a press': {
    act: panel => panel.panel.steps.hand(cx => cx.notify()),
    shows: panel => panel.panel.drawn.heights,
  },
}

test('a reply typed while its page slides in shows at each key', async () => {
  const panel = await slidingToAll()
  panel.click(found(panel.drawOnce(), ASK))
  await panel.settle()
  for (let frames = 0; frames < 6; frames += 1) drawAfter(panel, FRAME_MS)
  const reply = allOf(found(panel.drawOnce(), ASK)).find(n => n.label === 'Reply')
  if (reply === undefined) throw new Error('Reply is not drawn')
  panel.click(reply)
  await panel.settle()
  panel.drawAsked()
  const { input } = panel.panel
  if (input === null) throw new Error('no reply is open')
  const isFieldDrawn = () => allOf(panel.drawOnce()).some(n => n.field === (input.state as unknown))
  const { heights } = panel.panel.drawn
  typeIn(input.state, 'Ship on Friday')
  panel.drawAsked()
  expect([isSliding(panel.drawOnce()), isFieldDrawn(), input.state.value()]).toEqual([true, true, 'Ship on Friday'])
  expect(panel.panel.drawn.heights).not.toBe(heights)
})

for (const [what, { act, shows }] of Object.entries(doneInSlide)) {
  test(`${what} shows while the page still slides, with what waited`, async () => {
    const panel = await slidingToAll()
    const before = shows(panel)
    act(panel)
    await panel.settle()
    panel.drawAsked()
    const root = drawAfter(panel, FRAME_MS)
    expect(isSliding(root)).toBe(true)
    expect(shows(panel)).not.toBe(before)
  })
}

test('how a press went shows while the next page still slides, once a read finds it', async () => {
  const panel = await slidingToAll(async at => {
    at.click(buttonOf(at, pageRow('d12'), 'Explain'))
    for (let frames = 0; frames < 3; frames += 1) {
      drawAfter(at, FRAME_MS)
      await at.settle()
    }
  })
  const sent = pressFile(writtenFiles.at(-1)?.text ?? '')
  if (!sent.ok || !isPressFile(sent.file)) throw new Error('the press was not written')
  const { heights } = panel.panel.drawn
  const lastPress = { id: sent.file.id, outcome: 'refused', why: 'The session ended.' }
  sessionFiles.set(pathOf(WORKER), JSON.stringify({ ...JSON.parse(fileOf(WORKER, now())), lastPress }))
  await reread(panel)
  panel.drawAsked()
  expect(isSliding(drawAfter(panel, FRAME_MS))).toBe(true)
  expect(panel.panel.drawn.heights).not.toBe(heights)
})

test('what waited for a slide shows on the page a press goes to before the slide ends', async () => {
  const panel = await slidingToAll()
  await changedInSlide(panel)
  panel.click(nameOn(panel.drawOnce(), WORKER))
  panel.paint()
  const asks = (root: Painted) => allOf(pageOf(root, WORKER.address)).filter(n => n.id === pageRow('d13')).length
  expect(asks(drawAfter(panel, FRAME_MS))).toBe(0)
  toAll(panel)
  drawAfter(panel, SLIDE_MS * 2)
  expect(isAskOn(drawAfter(panel, 60_000))).toBe(false)
})

test('a pane that nobody sees ends a slide, and none plays as it comes back', async () => {
  const panel = await measuredOn(LEAD)
  panel.click(nameOn(panel.paint(), WORKER))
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
  panel.click(nameOn(panel.paint(), WORKER))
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
  panel.click(nameOn(panel.paint(), WORKER))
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
