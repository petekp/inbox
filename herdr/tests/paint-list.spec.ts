import { expect, test } from 'bun:test'

import { LEAVE_FADE_MS, ENTER_FADE_MS } from '../../core/view/row-motion'
import { allOf, focusTerminal, openPanel } from './gpui-stand-in'
import type { Painted, StandInScroll } from './gpui-stand-in'

type Panel = Awaited<ReturnType<typeof openPanel>>

function scrollOf(panel: Panel): StandInScroll {
  const list = allOf(panel.paint()).find(n => n.id === 'inbox-list')
  if (!list?.scroll) throw new Error('the list tracks no scroll position')
  return list.scroll
}

function show(panel: Panel, id: string): StandInScroll {
  const target = allOf(panel.paint()).find(n => n.id === id)
  if (!target) throw new Error(`no ${id} is drawn`)
  panel.click(target)
  return scrollOf(panel)
}

test('each tab keeps where the person left it and opens at its top the first time, and Help opens at its top each time', async () => {
  const panel = await openPanel()
  scrollOf(panel).y = 120
  expect(show(panel, 'tab findings').y).toBe(0)
  scrollOf(panel).y = 80
  expect(show(panel, 'help').y).toBe(0)
  scrollOf(panel).y = 40
  expect(show(panel, 'back').y).toBe(80)
  expect(show(panel, 'tab needsYou').y).toBe(120)
  expect(show(panel, 'tab findings').y).toBe(80)
  expect(show(panel, 'help').y).toBe(0)
})

test('a move the look makes opens its tab at the top, and a switch to another session opens every place there', async () => {
  const panel = await openPanel()
  scrollOf(panel).y = 120
  show(panel, 'tab findings').y = 80
  panel.panel.page.run(
    { kind: 'tab-shown', tab: 'needsYou', startsOver: true },
    null,
    panel.panel.steps.contextOf(panel.cx as never),
  )
  expect(show(panel, 'tab needsYou').y).toBe(0)
  expect(show(panel, 'tab findings').y).toBe(80)
  focusTerminal('t2')
  panel.paint()
  focusTerminal('t1')
  panel.paint()
  await panel.settle()
  expect(scrollOf(panel).y).toBe(0)
})

const VIEWPORT = 400

async function fadesAt(panel: Panel, y: number, content: number) {
  Object.assign(scrollOf(panel), { y, viewport: VIEWPORT, content })
  panel.paint()
  await panel.settle()
  const root = panel.paint()
  const fade = (edge: string): Painted => {
    const found = allOf(root).find(n => n.id === `scroll fade ${edge}`)
    if (!found) throw new Error(`no ${edge} fade is drawn`)
    return found
  }

  return { top: fade('top'), bottom: fade('bottom') }
}

const opacities = (f: { top: Painted; bottom: Painted }) => [f.top.style.opacity, f.bottom.style.opacity]

test('each edge fade shows only while rows sit past its edge, at the top, the middle and the end of a list and in one that fits', async () => {
  const panel = await openPanel()
  expect(opacities(await fadesAt(panel, 0, 1_000))).toEqual([0, 1])
  expect(opacities(await fadesAt(panel, 300, 1_000))).toEqual([1, 1])
  expect(opacities(await fadesAt(panel, 600, 1_000))).toEqual([1, 0])
  expect(opacities(await fadesAt(panel, 0, VIEWPORT))).toEqual([0, 0])
})

test('a tab drawn before its first read draws both fades, so neither dips while the read comes', async () => {
  const panel = await openPanel()
  await fadesAt(panel, 300, 1_000)
  show(panel, 'tab findings')
  const root = panel.paint()
  const opacity = (edge: string) => allOf(root).find(n => n.id === `scroll fade ${edge}`)?.style.opacity
  expect([opacity('top'), opacity('bottom')]).toEqual([1, 1])
})

test('an edge fade fades in and out rather than popping', async () => {
  const panel = await openPanel()
  await fadesAt(panel, 0, 1_000)
  const shown = (await fadesAt(panel, 300, 1_000)).top
  expect(shown.style.opacity).toBe(1)
  expect(shown.transitions.get('opacity')).toBe(ENTER_FADE_MS)
  const hidden = (await fadesAt(panel, 0, 1_000)).top
  expect(hidden.style.opacity).toBe(0)
  expect(hidden.transitions.get('opacity')).toBe(LEAVE_FADE_MS)
})

test('a wheel that leaves both edges as they were reads the list without drawing again, and one that reaches an edge draws once', async () => {
  const panel = await openPanel()
  await fadesAt(panel, 300, 1_000)
  const list = allOf(panel.paint()).find(n => n.id === 'inbox-list')
  const scroll = list?.scroll
  const wheel = list?.wheel
  if (!scroll || !wheel) throw new Error('the list takes no wheel')
  await panel.settle()
  const drawsAfterWheelTo = async (y: number) => {
    const before = panel.cx.notifies
    scroll.y = y
    wheel({}, panel.cx)
    await panel.settle()
    return panel.cx.notifies - before
  }
  for (const y of [310, 320, 330]) expect(await drawsAfterWheelTo(y)).toBe(0)
  expect(await drawsAfterWheelTo(600)).toBe(1)
})

test("a finding's detail draws its inline Markdown as styled words, with none of its marks", async () => {
  const panel = await openPanel()
  show(panel, 'tab findings')
  show(panel, 'row d20')
  const drawn = allOf(panel.paint())
  const piece = (text: string) => drawn.find(n => n.text === text)

  expect(drawn.some(n => n.text?.includes('**') || n.text?.includes('`'))).toBe(false)
  expect(piece('same\xa0')?.style.isSemibold).toBe(true)
  expect(piece('onGesture')?.style.isFilled).toBe(true)
  expect(piece('apart')).toBeDefined()
  expect(piece('.')).toBeDefined()
})
