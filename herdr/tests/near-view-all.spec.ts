import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  LEAD,
  SAME_ID,
  WORKER,
  type Panel,
  activePage,
  buttonOf,
  fileOf,
  found,
  keyOf,
  later,
  now,
  openByName,
  openedOn,
  paintPage,
  pathOf,
  reread,
  scopedRow,
  startedAfresh,
  terminalOf,
  toAll,
  writeAsks,
  visitAllAgain,
} from './agents'
import { allOf, hostTasks, sessionFiles, setExtraTerminals, type Painted } from './gpui-stand-in'
import { drawnAgain, openCounted, stopStep } from './stopped-draws'
import { STROKE } from './stroke-fades'
import { finishSlide } from './page-slides'

const { HOLD_MS } = await import('../src/block-glide')

beforeEach(startedAfresh)

const FAR = 100_000
const MEASURED_PER_DRAW = 12
const ROW = scopedRow(WORKER, 'd12')

const listOn = (panel: Panel) => {
  const list = found(paintPage(panel), 'inbox-list')
  const { scroll, windowPointer } = list
  if (!scroll || !windowPointer) throw new Error('the list takes no scroll or no drag of its bar')
  return { scroll, windowPointer }
}

async function onAll(open?: () => Promise<Panel>) {
  const panel = await openedOn(LEAD, open)
  toAll(panel)
  finishSlide(panel)
  Object.assign(listOn(panel).scroll, { viewport: 200, content: FAR })
  panel.panel.scroll?.read()
  panel.paint()
  await panel.settle()
  return panel
}

const isDrawn = (panel: Panel, id: string) => allOf(paintPage(panel)).some(n => n.id === id)

const looksOf = (nodes: Painted[]) =>
  nodes.map(n => [n.id, n.text, n.style, [...n.springs], [...n.transitions], [...n.delays], [...n.easeIns]])

function measuredByItself(panel: Panel) {
  const pages = new Set<unknown>()
  const rows = new Set<string>()
  for (let frames = 0; frames < 60; frames += 1) {
    later(20)
    hostTasks().runWaiting(1_000)
    for (const n of allOf(panel.drawAsked())) {
      if (n.id?.startsWith('box ')) rows.add(n.id)
      n.onSize?.({ width: 300, height: 40 }, panel.cx)
    }
    pages.add(panel.panel.drawn.heights)
  }
  return { pages: pages.size, rows: rows.size }
}

function measure(panel: Panel) {
  for (const node of allOf(panel.paint())) node.onSize?.({ width: 300, height: 40 }, panel.cx)
}

test('an open reply on All keeps its field while the list is scrolled away from it', async () => {
  const panel = await onAll()
  panel.click(buttonOf(panel, ROW, 'Reply'))
  const field = panel.panel.input?.state
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  const other = scopedRow(WORKER, 'd11')
  expect(isDrawn(panel, other)).toBe(true)
  listOn(panel).scroll.y = FAR / 2
  panel.panel.scroll?.read()
  panel.paint()
  await panel.settle()
  expect([ROW, other].map(id => isDrawn(panel, id))).toEqual([true, false])
  expect(panel.panel.input?.state).toBe(field)
})

test('rows left out keep the heights they settle at, whichever part of the list measured them', async () => {
  const panel = await onAll()
  const sizeOf = (n: Painted) => ({ width: 300, height: 20 * allOf(n).filter(k => k.text).length })
  const listHeight = () => {
    for (let draws = 0; draws < 20; draws += 1) {
      later(20)
      for (const n of allOf(panel.paint())) n.onSize?.(sizeOf(n), panel.cx)
    }
    later(60_000)
    const list = allOf(panel.paint())
    const boxes = list.filter(n => n.id?.startsWith('box '))
    const spaces = list.filter(n => n.id?.startsWith('left out '))
    const isDrawn = (n: Painted) => n.style.h !== undefined && n.style.isAbsolute !== true
    const heights = [...boxes.flatMap(n => n.kids), ...spaces].filter(isDrawn).map(n => Number(n.style.h))
    return { spaces: spaces.length, height: heights.reduce((sum, h) => sum + h, 0) }
  }
  const scrollTo = (y: number, viewport: number) => {
    Object.assign(listOn(panel).scroll, { y, viewport })
    panel.panel.scroll?.read()
  }
  scrollTo(0, 10)
  const short = listHeight()
  scrollTo(0, FAR)
  const whole = listHeight()
  expect(short.spaces).toBeGreaterThan(0)
  expect(whole).toEqual({ spaces: 0, height: short.height })
})

test('a row scrolled out of view and back draws at once as it did before it left', async () => {
  const panel = await onAll()
  const row = scopedRow(SAME_ID, 'd11')
  listOn(panel).scroll.viewport = 600
  panel.panel.scroll?.read()
  const measured = () => {
    for (let draws = 0; draws < 10; draws += 1) measure(panel)
    later(60_000)
    measure(panel)
  }
  const scrollTo = (y: number) => {
    listOn(panel).scroll.y = y
    panel.panel.scroll?.read()
  }
  const isHiddenCopy = ({ style }: Painted) => style.isAbsolute === true && style.opacity === 0
  const shapeOf = (n: Painted): unknown => [n.text, n.style, n.kids.filter(k => !isHiddenCopy(k)).map(shapeOf)]
  const rowShape = () => shapeOf(found(panel.paint(), row))
  measured()
  const before = rowShape()
  scrollTo(FAR / 2)
  for (let draws = 0; draws < 3; draws += 1) measure(panel)
  expect(isDrawn(panel, row)).toBe(false)
  scrollTo(0)
  expect(rowShape()).toEqual(before)
})

test('a minute that passes changes the ages on screen and draws no more blocks', async () => {
  const panel = await onAll()
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  measure(panel)
  listOn(panel).scroll.y = 1_000
  panel.panel.scroll?.read()
  const drawn = () => {
    const nodes = allOf(panel.paint())
    return { ids: nodes.flatMap(n => (n.id ? [n.id] : [])), words: JSON.stringify(nodes.map(n => n.text ?? null)) }
  }
  measure(panel)
  const before = drawn()
  later(60_000)
  const after = drawn()
  expect(after.words).not.toBe(before.words)
  expect(after.ids).toEqual(before.ids)
})

test('a drag of the scroll bar draws again once it comes near blocks left out, and a pointer that only passes does not', async () => {
  const panel = await onAll()
  const drawsAfter = (button: string | null, y: number) => {
    const { scroll, windowPointer } = listOn(panel)
    const before = panel.cx.notifies
    scroll.y = y
    windowPointer({ pressed_button: button }, panel.cx)
    return panel.cx.notifies - before
  }
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  expect(drawsAfter('left', 100)).toBe(1)
  expect(drawsAfter('left', 110)).toBe(0)
  expect(drawsAfter(null, 1_500)).toBe(0)
  expect(drawsAfter('left', 1_500)).toBe(1)
})

test('rows that open out of sight on All glide in empty boxes, and show their words in the same boxes, at once and whole, in view', async () => {
  const panel = await onAll()
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  const scrollTo = (viewport: number) => {
    Object.assign(listOn(panel).scroll, { viewport, y: 0 })
    panel.panel.scroll?.read()
    measure(panel)
  }
  const boxesIn = (nodes: Painted[]) =>
    new Map(
      nodes
        .filter(n => n.id?.startsWith('box '))
        .map(n => {
          const nodes = allOf(n)
          const [space, content] = n.kids
          const isHidden = nodes.some(k => k.kids.length > 0 && k.transitions.has('opacity') && k.style.opacity === 0)
          const ids = [space?.id, content?.id]
          const strokes = nodes.flatMap(k => (k.id && STROKE.test(k.id) ? [k.id] : []))
          return [n.id, { ids, strokes, height: content?.style.h, hasWords: nodes.some(k => k.text), isHidden }]
        }),
    )
  for (const a of [SAME_ID, WORKER]) await writeAsks(panel, a, false)
  visitAllAgain(panel)
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  scrollTo(40)
  for (const a of [SAME_ID, WORKER]) await writeAsks(panel, a, true)
  measure(panel)
  const { rows } = panel.panel.drawn.on.all ?? {}
  if (!rows?.newRows) throw new Error('nothing waits to come onto All')
  panel.panel.scopes.all.handleButton(rows.newRows.button, rows, panel.panel.steps.contextOf(panel.cx as never))
  measure(panel)
  later(HOLD_MS)
  measure(panel)
  later(20)
  const empty = [...boxesIn(allOf(panel.paint()))].filter(
    ([id, box]) => !box.hasWords && id !== `box does ${keyOf(WORKER)}`,
  )
  expect(empty.length).toBeGreaterThan(0)
  Object.assign(listOn(panel).scroll, { viewport: FAR })
  panel.panel.scroll?.read()
  const list = allOf(panel.paint())
  const inView = boxesIn(list)
  const lineBoxes = list.filter(n => n.id?.startsWith('fit goal') && allOf(n).some(k => k.text))
  expect(lineBoxes.length).toBeGreaterThan(0)
  expect(lineBoxes.map(n => n.style.h)).not.toContain(0)
  for (const [id, box] of empty) {
    expect(box.height).toBeGreaterThan(0)
    expect(inView.get(id)).toEqual({
      ids: box.ids,
      strokes: box.strokes,
      height: undefined,
      hasWords: true,
      isHidden: false,
    })
  }
})

test('rows that open out of sight on a coordinator’s page keep the connectors to their step in empty boxes', async () => {
  const panel = await openedOn(LEAD)
  panel.run([{ type: 'show-tab', tab: 'overview' }])
  await writeAsks(panel, LEAD, false)
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  Object.assign(listOn(panel).scroll, { viewport: 40, content: FAR, y: 0 })
  panel.panel.scroll?.read()
  measure(panel)
  await writeAsks(panel, LEAD, true)
  measure(panel)
  later(HOLD_MS)
  measure(panel)
  later(20)
  const boxes = allOf(panel.paint()).filter(n => n.id?.startsWith('box '))
  const empty = boxes.map(allOf).filter(nodes => nodes.every(n => !n.text))
  const connected = empty.filter(nodes => nodes.some(n => n.id && STROKE.test(n.id)))
  expect(connected.map(nodes => nodes[0]?.id)).toContain('box m3-d11')
})

test('a coordinator’s page opened again draws the rows at its top at once, wherever it was scrolled before', async () => {
  const panel = await openedOn(LEAD)
  Object.assign(listOn(panel).scroll, { viewport: 40, content: FAR })
  panel.panel.scroll?.read()
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  const goal = allOf(paintPage(panel)).find(n => n.id?.startsWith('box '))?.id
  if (goal === undefined || goal === null) throw new Error('the page draws no block')
  expect(isDrawn(panel, goal)).toBe(true)
  listOn(panel).scroll.y = FAR / 2
  panel.panel.scroll?.read()
  expect(isDrawn(panel, goal)).toBe(false)
  toAll(panel)
  panel.paint()
  later(60_000)
  hostTasks().runWaiting(60_000)
  panel.paint()
  Object.assign(listOn(panel).scroll, { viewport: FAR })
  panel.panel.scroll?.read()
  const frames: boolean[] = []
  const stop = panel.onDraw(root => {
    const top = panel.panel.pages.top
    if (top.is === 'session' && top.key === keyOf(LEAD)) frames.push(allOf(activePage(root)).some(n => n.id === goal))
  })
  try {
    openByName(panel, LEAD)
    panel.drawAsked()
  } finally {
    stop()
  }
  expect(frames.slice(0, 2)).toEqual([true, true])
})

test('a drag past the blocks on screen asks for a draw again after Herdr stopped the draw of more', async () => {
  const panel = await onAll(openCounted)
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  const { scroll, windowPointer } = listOn(panel)
  const drag = () => {
    const before = panel.cx.notifies
    windowPointer({ pressed_button: 'left' }, panel.cx)
    return panel.cx.notifies - before
  }
  scroll.y = 1_500
  stopStep(panel, 0, 1, () => expect(drag()).toBe(1))
  expect(drag()).toBe(1)
  drawnAgain(panel, later)
  panel.paint()
  expect(drag()).toBe(0)
})

test('a list whose rows report their sizes a few at a time is worked out no more often for it, and shows what a new page does', async () => {
  const panel = await openedOn(LEAD)
  const agents = Array.from({ length: 24 }, (_, i) => ({ ...LEAD, address: `t${i + 20}`, id: `s-${i}` }))
  for (const a of agents) sessionFiles.set(pathOf(a), fileOf(a, now()))
  const terminals = agents.map(a => terminalOf(a))
  for (const { labels } of terminals) delete labels['fleet.parent']
  setExtraTerminals([terminalOf(LEAD), ...terminals])
  await reread(panel)
  toAll(panel)
  panel.paint()
  await reread(panel)
  panel.paint()
  later(60_000)
  panel.paint()
  Object.assign(listOn(panel).scroll, { viewport: 200, content: FAR })
  panel.panel.scroll?.read()
  panel.paint()
  const { rows, pages } = measuredByItself(panel)
  expect(rows).toBeGreaterThan(50)
  expect(pages).toBeLessThan(rows / MEASURED_PER_DRAW)
  const { heights } = panel.panel.drawn
  panel.panel.steps.scrollContextOf(panel.cx as never).notify()
  panel.drawAsked()
  const shown = looksOf(allOf(panel.drawAsked()))
  expect(panel.panel.drawn.heights).toBe(heights)
  expect(shown).toEqual(looksOf(allOf(panel.paint())))
  expect(panel.panel.drawn.heights).not.toBe(heights)
})

test('a list that only scrolled shows what a page worked out whole shows there', async () => {
  const panel = await onAll()
  const root = () => allOf(panel.drawAsked())
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  measure(panel)
  const places = [150, 600, 1_000, 1_400, 1_000, 600, 0]
  const shown = places.map(y => {
    const { scroll, windowPointer } = listOn(panel)
    const { heights } = panel.panel.drawn
    scroll.y = y
    windowPointer({ pressed_button: 'left' }, panel.cx)
    root()
    const picked = looksOf(root())
    const isPickedOnly = panel.panel.drawn.heights === heights
    expect(picked).toEqual(looksOf(allOf(panel.paint())))
    measure(panel)
    panel.paint()

    return { isPickedOnly, ids: picked.length }
  })
  expect(shown.filter(s => s.isPickedOnly).length).toBeGreaterThan(3)
})
