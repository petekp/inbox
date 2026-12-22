import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import {
  HERE,
  LEAD,
  WORKER,
  type Panel,
  buttonOf,
  found,
  later,
  openedOn,
  scopedRow,
  startedAfresh,
  toAll,
} from './agents'
import { allOf } from './gpui-stand-in'

beforeEach(startedAfresh)

const FAR = 100_000
const ROW = scopedRow(WORKER, 'd13')

const listOn = (panel: Panel) => {
  const list = found(panel.paint(), 'inbox-list')
  const { scroll, windowPointer } = list
  if (!scroll || !windowPointer) throw new Error('the list takes no scroll or no drag of its bar')
  return { scroll, windowPointer }
}

async function onAll() {
  const panel = await openedOn(LEAD)
  toAll(panel)
  Object.assign(listOn(panel).scroll, { viewport: 200, content: FAR })
  panel.panel.scroll?.read()
  panel.paint()
  await panel.settle()
  return panel
}

const isDrawn = (panel: Panel, id: string) => allOf(panel.paint()).some(n => n.id === id)

function measure(panel: Panel) {
  for (const node of allOf(panel.paint())) node.onSize?.({ width: 300, height: 40 }, panel.cx)
}

test('an open reply on All keeps its field while the list is scrolled away from it', async () => {
  const panel = await onAll()
  panel.click(buttonOf(panel, ROW, 'Reply'))
  const field = panel.panel.input?.state
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  const other = scopedRow(HERE, 'd15')
  expect(isDrawn(panel, other)).toBe(true)
  listOn(panel).scroll.y = FAR / 2
  panel.panel.scroll?.read()
  panel.paint()
  await panel.settle()
  expect([ROW, other].map(id => isDrawn(panel, id))).toEqual([true, false])
  expect(panel.panel.input?.state).toBe(field)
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
  expect(drawsAfter('left', 100)).toBe(1)
  expect(drawsAfter('left', 110)).toBe(0)
  expect(drawsAfter(null, 1_500)).toBe(0)
  expect(drawsAfter('left', 1_500)).toBe(1)
})

test('rows that open out of sight glide in empty boxes, and show their words in the same boxes once in view', async () => {
  const panel = await onAll()
  for (let draws = 0; draws < 10; draws += 1) measure(panel)
  later(60_000)
  const scrollTo = (viewport: number) => {
    Object.assign(listOn(panel).scroll, { viewport, y: 0 })
    panel.panel.scroll?.read()
    measure(panel)
  }
  const boxes = () =>
    new Map(
      allOf(panel.paint())
        .filter(n => n.id?.startsWith('box '))
        .map(n => {
          const nodes = allOf(n)
          const [space, content] = n.kids
          return [n.id, { ids: [space?.id, content?.id], height: content?.style.h, hasWords: nodes.some(k => k.text) }]
        }),
    )
  scrollTo(40)
  panel.press('w')
  panel.paint()
  later(20)
  const empty = [...boxes()].filter(([, box]) => !box.hasWords)
  expect(empty.length).toBeGreaterThan(0)
  scrollTo(FAR)
  const inView = boxes()
  for (const [id, box] of empty) {
    expect(box.height).toBeGreaterThan(0)
    expect(inView.get(id)).toMatchObject({ ids: box.ids, hasWords: true })
  }
})
