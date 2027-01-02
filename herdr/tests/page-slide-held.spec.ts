import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { isPressFile, pressFile } from '../../core/remote/herdr-press-file'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import { SLIDE_MS } from '../src/slide'
import {
  LEAD,
  WORKER,
  type Panel,
  activePage,
  buttonOf,
  fileOf,
  found,
  later,
  nameOn,
  now,
  pageRow,
  paintUpdate,
  pathOf,
  reread,
  scopedRow,
  showEveryOther,
  startedAfresh,
  toAll,
  writeAsks,
} from './agents'
import { allOf, focusTerminal, hostTasks, sessionFiles, typeIn, writtenFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import { WIDTH, FRAME_MS, pagesOn, drawAfter, pressOnTop, measure, measuredOn, pageOf } from './page-slides'

beforeEach(startedAfresh)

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
  pressOnTop(panel, panel.paint(), 'back to all')
  panel.paint()
  drawAfter(panel, FRAME_MS)
  return panel
}

const HOUR_MS = 3_600_000

const isSliding = (root: Painted) => pagesOn(root).length > 1

const isAskOpen = (root: Painted) => {
  const row = allOf(activePage(root)).find(n => n.id === ASK)
  return row !== undefined && !allOf(row).some(n => n.text === '✓')
}

const isNameOf =
  ({ address }: typeof WORKER) =>
  (n: Painted) =>
    n.text === address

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
  expect(slides.map(root => [isSliding(root), isAskOpen(root)])).toEqual(slides.map(() => [true, true]))
  expect(panel.panel.drawn.heights).toBe(heights)
  later(SLIDE_MS)
  hostTasks().runWaiting(SLIDE_MS)
  panel.drawAsked()
  expect([isSliding(panel.drawAsked()), panel.panel.drawn.listHeight]).toEqual([false, 1_960])
  expect(isAskOpen(drawAfter(panel, 60_000))).toBe(false)
})

test('a clock set back as a page slides in ends the wait', async () => {
  const panel = await slidingToAll()
  later(-HOUR_MS)
  await changedInSlide(panel)
  expect(isSliding(drawAfter(panel, FRAME_MS))).toBe(false)
  expect(panel.panel.drawn.listHeight).toBe(1_960)
  paintUpdate(panel)
  expect(isAskOpen(drawAfter(panel, 60_000))).toBe(false)
})

const ROW_HEIGHT = 44
const SHORT_ROW = 8

const byName = (panel: Panel) => panel.click(nameOn(panel.paint(), WORKER))

async function goingBackToAll(
  change = (_panel: Panel) => {},
  open = byName,
  at = LEAD,
  rowHeight = ROW_HEIGHT,
): Promise<Panel> {
  const panel = await measuredOn(at)
  toAll(panel)
  for (let draws = 0; draws < 6; draws += 1) {
    panel.measure(n => ({ width: WIDTH, height: n.id === 'inbox-list' ? 1_900 : rowHeight }))
    drawAfter(panel, SLIDE_MS * 2)
  }
  open(panel)
  panel.paint()
  drawAfter(panel, SLIDE_MS * 2)
  await panel.settle()
  measure(panel)
  change(panel)
  pressOnTop(panel, panel.drawOnce(), 'back to all')
  return panel
}

async function backToMeasuredAll(...how: Parameters<typeof goingBackToAll>): Promise<Panel> {
  const panel = await goingBackToAll(...how)
  panel.drawAsked()
  return panel
}

const waysFromAll: Record<string, [(panel: Panel) => void, typeof LEAD]> = {
  'a session under another': [byName, LEAD],
  "the terminal's session its button opened": [panel => pressOnTop(panel, panel.paint(), 'page-here'), WORKER],
}

for (const [from, [open, at]] of Object.entries(waysFromAll)) {
  test(`All comes back from ${from} at the sizes it had, and measuring them again changes nothing`, async () => {
    const panel = await backToMeasuredAll(undefined, open, at)
    const { drawn } = panel.panel
    expect([drawn.listHeight, drawn.heights.get(ASK.replace(/^row/, 'title'))]).toEqual([1_900, ROW_HEIGHT])
    const page = pageOf(panel.drawOnce(), 'All sessions')
    for (const n of allOf(page))
      n.onSize?.({ width: WIDTH, height: n.id === 'inbox-list' ? 1_900 : ROW_HEIGHT }, panel.cx)
    expect(panel.panel.drawn.heights.newlySized.size).toBe(0)
  })
}

for (const [to, [open, at]] of Object.entries(waysFromAll)) {
  test(`no page is worked out while ${to} slides in from All`, async () => {
    const panel = await backToMeasuredAll(undefined, open, at)
    drawAfter(panel, SLIDE_MS * 2)
    await panel.settle()
    drawAfter(panel, SLIDE_MS * 2)
    open(panel)
    panel.drawAsked()
    const { heights } = panel.panel.drawn
    const isHeld = []
    for (let frames = 0; frames < 4; frames += 1) {
      const root = drawAfter(panel, FRAME_MS)
      await panel.settle()
      isHeld.push([isSliding(root), panel.panel.drawn.heights === heights])
    }
    expect(isHeld).toEqual(isHeld.map(() => [true, true]))
  })
}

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

async function backWithRowInView() {
  const panel = await goingBackToAll(undefined, byName, LEAD, SHORT_ROW)
  const { scroll, wheel } = found(pageOf(panel.drawAsked(), 'All sessions'), 'inbox-list')
  if (!scroll || !wheel) throw new Error('the list takes no wheel')
  return { panel, scroll, wheel: () => wheel({}, panel.cx) }
}

async function drawnToSlideEnd(panel: Panel) {
  for (let ms = 0; ms < SLIDE_MS * 2; ms += FRAME_MS) {
    drawAfter(panel, FRAME_MS)
    await panel.settle()
  }
  expect(isSliding(panel.drawOnce())).toBe(false)
}

test('All moves its list to the row the person left as the slide starts, and not as it ends', async () => {
  const { panel, scroll } = await backWithRowInView()
  scroll.scrolledTo = []
  expect(isSliding(drawAfter(panel, FRAME_MS))).toBe(true)
  expect(scroll.scrolledTo).toHaveLength(1)
  await drawnToSlideEnd(panel)
  expect(scroll.scrolledTo).toHaveLength(1)
})

test('a list the person scrolls as All slides in stays where they put it', async () => {
  const { panel, scroll, wheel } = await backWithRowInView()
  wheel()
  scroll.scrolledTo = []
  await drawnToSlideEnd(panel)
  expect(scroll.scrolledTo).toEqual([])
})

const doneInSlide: Record<string, { act: (panel: Panel) => void; shows: (panel: Panel) => unknown }> = {
  'a key': {
    act: panel => panel.press('j'),
    shows: panel => panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)?.id,
  },
  'a press on a row': {
    act: panel => panel.click(found(activePage(panel.drawOnce()), ASK)),
    shows: panel => allOf(found(activePage(panel.drawOnce()), ASK)).some(n => n.label === CONTROLS_COPY.more),
  },
  'the answer to a press': {
    act: panel => panel.panel.steps.hand(cx => cx.notify()),
    shows: panel => panel.panel.drawn.heights,
  },
  'the answer to a key or a press in the bar': {
    act: panel => {
      const own = panel.panel.steps.inputContextOf(panel.cx as never)
      own.spawn(async later => later.notify())
    },
    shows: panel => panel.panel.drawn.heights,
  },
  'the terminal they go to': {
    act: () => focusTerminal(WORKER.address),
    shows: panel =>
      allOf(activePage(panel.drawOnce())).some(n => n.id === 'page-here' && allOf(n).some(isNameOf(WORKER))),
  },
}

test('a reply typed while its page slides in shows at each key', async () => {
  const panel = await slidingToAll()
  panel.click(found(activePage(panel.drawOnce()), ASK))
  await panel.settle()
  for (let frames = 0; frames < 6; frames += 1) drawAfter(panel, FRAME_MS)
  showEveryOther(panel)
  drawAfter(panel, FRAME_MS)
  const reply = allOf(found(activePage(panel.drawOnce()), ASK)).find(n => n.label === 'Reply')
  if (reply === undefined) throw new Error('Reply is not drawn')
  panel.click(reply)
  await panel.settle()
  panel.drawAsked()
  const { input } = panel.panel
  if (input === null) throw new Error('no reply is open')
  const isFieldDrawn = () => allOf(activePage(panel.drawOnce())).some(n => n.field === (input.state as unknown))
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
  expect(isAskOpen(drawAfter(panel, 60_000))).toBe(false)
})
