import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { LEAVE_FADE_MS, ENTER_FADE_MS } from '../../core/view/row-motion'
import { END_SPACE } from '../src/paint-theme'
import { found, paintPage, showEveryOther, startedAfresh } from './agents'
import { allOf, focusTerminal, hostTasks, openPanel, setExtraTerminals, typeIn } from './gpui-stand-in'
import type { Painted, StandInScroll } from './gpui-stand-in'
import { ListWindow } from './list-window'
import { openOn, PAGES, pressesSent, type PageOn } from './stopped-draws'
import { finishSlide } from './page-slides'

type Panel = Awaited<ReturnType<typeof openPanel>>

beforeEach(() => {
  startedAfresh()
  setExtraTerminals([])
  focusTerminal('t1')
})

function scrollOf(panel: Panel): StandInScroll {
  const list = allOf(paintPage(panel)).find(n => n.id === 'inbox-list')
  if (!list?.scroll) throw new Error('the list tracks no scroll position')
  return list.scroll
}

function show(panel: Panel, id: string): StandInScroll {
  const target = allOf(paintPage(panel)).find(n => n.id === id)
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
  finishSlide(panel)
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
  const list = allOf(paintPage(panel)).find(n => n.id === 'inbox-list')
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

test("a finding's detail draws the words of its Markdown, with none of its marks", async () => {
  const panel = await openPanel()
  show(panel, 'tab findings')
  show(panel, 'row d20')
  const drawn = allOf(paintPage(panel))

  expect(drawn.some(n => n.text?.includes('**') || n.text?.includes('`'))).toBe(false)
  expect(drawn.some(n => n.text?.includes('onGesture'))).toBe(true)
  expect(drawn.some(n => n.text?.includes('apart'))).toBe(true)
})

const LOW = 90
const SHORT = 160
const TALL = 400
const SETTLED_FRAMES = 60

async function windowOn(on: PageOn, height: number) {
  const panel = await openOn(on)
  const list = new ListWindow(panel, height)
  await list.frames(SETTLED_FRAMES)
  const pressed = async (key: string) => {
    list.press(key)
    return list.frames(SETTLED_FRAMES)
  }

  return { panel, list, pressed }
}

for (const { name, on } of PAGES) {
  test(`j and k bring the whole selected row into view on ${name}, or its top when it is taller`, async () => {
    for (const height of [SHORT, TALL]) {
      const { list, pressed } = await windowOn(on, height)
      const rows = new Set<string | undefined>()
      for (const key of 'jjjjjkkkkkkk') {
        const last = (await pressed(key)).at(-1)
        rows.add(last?.id)
        expect({ height, key, last, isWhole: last && list.isWhole(last) }).toMatchObject({ isWhole: true })
      }
      expect(rows.size).toBeGreaterThan(3)
    }
  }, 60_000)

  test(`a key for the selected row on ${name} shows its button while it is out of view, and acts once it shows`, async () => {
    const { panel, list, pressed } = await windowOn(on, SHORT)
    const [next] = (await pressed('j')).slice(-1)
    showEveryOther(panel)
    await list.frames(SETTLED_FRAMES)
    list.wheelTo(10_000)
    const away = (await list.frames(2)).at(-1)
    expect(away?.top).toBeLessThan(-(away?.height ?? 0))
    await pressed('b')
    await panel.settle()
    expect(pressesSent()).toEqual([])
    expect(list.isKeyShown('b')).toBe(true)
    list.press('b')
    await panel.settle()

    expect(pressesSent()).toMatchObject([{ press: { action: 'answer', id: next?.id?.split('/').at(-1) } }])
  }, 60_000)

  test(`an answer key for a row that j just picked on ${name} sends nothing while the rows still move, and acts once they rest`, async () => {
    for (const framesAfter of [1, 6, 12, 18]) {
      const { panel, list, pressed } = await windowOn(on, TALL)
      const picked = (await pressed('j')).at(-1)
      await pressed('j')
      list.press('k')
      await list.frames(framesAfter)
      const sentBefore = pressesSent().length
      list.press('b')
      await panel.settle()
      expect({ framesAfter, sent: pressesSent().slice(sentBefore) }).toEqual({ framesAfter, sent: [] })
      await list.frames(SETTLED_FRAMES)
      list.press('b')
      await panel.settle()

      const sent = pressesSent().slice(sentBefore)
      expect({ framesAfter, sent }).toMatchObject({
        sent: [{ press: { action: 'answer', id: picked?.id?.split('/').at(-1) } }],
      })
    }
  }, 60_000)
}

for (const { name, on } of PAGES)
  test(`Reply on the last row of ${name}, and each edit in it, brings the end of its field clear of the bottom fade`, async () => {
    for (const height of [SHORT, TALL]) {
      const { panel, list, pressed } = await windowOn(on, height)
      for (const key of 'jjjjjjjjjjjjj') await pressed(key)
      while (panel.panel.blocks.every(b => b.kind !== 'row' || !b.isSelected)) await pressed('k')
      const endOf = (row?: { top: number; height: number }) => (row?.top ?? NaN) + (row?.height ?? NaN)
      const opened = (await pressed('t')).at(-1)
      expect(panel.panel.input?.rowId).toBe(opened?.id)
      expect(endOf(opened)).toBeLessThan(height - END_SPACE + 1)
      list.wheelTo(0)
      await list.frames(SETTLED_FRAMES)
      typeIn(panel.panel.input?.state, 'After the review')
      const edited = (await list.frames(SETTLED_FRAMES)).at(-1)
      expect(endOf(edited)).toBeLessThan(height - END_SPACE + 1)
    }
  }, 60_000)

test('a key shows its button again after the row j moved from closed out of view', async () => {
  const { list, pressed } = await windowOn('all', SHORT)
  await pressed('j')
  list.press('j')
  await list.frames(4)
  list.wheelTo(10_000)
  await list.frames(SETTLED_FRAMES)
  await pressed('b')

  expect(list.isKeyShown('b')).toBe(true)
}, 60_000)

test('a key for a row the list scrolled back to shows it first while only the next draw has it', async () => {
  const { panel, list, pressed } = await windowOn('all', LOW)
  await pressed('j')
  const row = (await pressed('z')).at(-1)
  if (!row) throw new Error('j picked no row')
  list.wheelTo(10_000)
  await list.frames(SETTLED_FRAMES)
  const { page } = panel.panel.steps
  hostTasks().roundsPerDraw = 1
  list.dragBarTo(row.y)
  const root = panel.drawOnce()
  for (let round = 0; panel.panel.steps.page === page && round < 50; round += 1) hostTasks().runNext()
  hostTasks().roundsPerDraw = Infinity
  expect(panel.panel.steps.page === page).toBe(false)
  panel.press('z', root)
  await list.frames(SETTLED_FRAMES)

  expect(panel.panel.blocks.find(b => b.id === row.id)).toMatchObject({ isCollapsed: true })
})

test('a second press of a key acts on the selected row in a list too low for a line between its fades', async () => {
  const { panel, list, pressed } = await windowOn('session', 50)
  const row = (await pressed('j')).at(-1)
  await pressed('b')
  await panel.settle()
  expect(pressesSent()).toEqual([])
  list.press('b')
  await panel.settle()

  expect(pressesSent()).toMatchObject([{ press: { action: 'answer', id: row?.id } }])
})

test('a click on a row leaves the list where it is', async () => {
  const { panel, list } = await windowOn('session', SHORT)
  list.wheelTo(400)
  const before = await list.frames(2)
  panel.click(found(panel.drawOnce(), 'row d12'))
  const shown = await list.frames(SETTLED_FRAMES)

  expect(shown.at(-1)?.id).toBe('d12')
  expect(new Set(shown.map(s => s.y))).toEqual(new Set(before.slice(-1).map(s => s.y)))
})

test('a list that j brought to a row stays where the scroll bar then moves it', async () => {
  const { list, pressed } = await windowOn('session', SHORT)
  await pressed('j')
  list.scroll.y = 300
  const shown = await list.frames(SETTLED_FRAMES)

  expect(new Set(shown.map(s => s.y))).toEqual(new Set([300]))
})

for (const { when, framesFirst } of [
  { when: 'before its draw', framesFirst: 0 },
  { when: 'while the rows still move', framesFirst: 4 },
]) {
  test(`a press on the scroll bar after j ${when} leaves the list where the bar takes it`, async () => {
    const { list, pressed } = await windowOn('session', SHORT)
    await pressed('j')
    list.press('j')
    await list.frames(framesFirst)
    list.pressBarAt(40)
    await list.frames(1)
    list.pressBarAt(20)
    const shown = await list.frames(SETTLED_FRAMES)

    expect(new Set(shown.map(s => s.y))).toEqual(new Set([20]))
  })

  test(`a press beside the list or on a row after j ${when} still leaves the whole row in view`, async () => {
    for (const at of [
      { x: 200, y: 40 },
      { x: -200, y: 40 },
      { x: -4, y: -30 },
      { x: -4, y: SHORT + 30 },
    ]) {
      const { list, pressed } = await windowOn('session', SHORT)
      await pressed('j')
      list.press('j')
      await list.frames(framesFirst)
      list.pressWindow(at)
      const last = (await list.frames(SETTLED_FRAMES)).at(-1)

      expect({ at, last, isWhole: last && list.isWhole(last) }).toMatchObject({ isWhole: true })
    }
  }, 60_000)

  test(`a wheel after j ${when} leaves the list where the person scrolls it`, async () => {
    const { list, pressed } = await windowOn('session', SHORT)
    await pressed('j')
    list.press('j')
    await list.frames(framesFirst)
    list.wheelTo(40)
    await list.frames(1)
    list.wheelTo(20)
    const shown = await list.frames(SETTLED_FRAMES)

    expect(new Set(shown.map(s => s.y))).toEqual(new Set([20]))
  })
}
