import { expect, test } from 'bun:test'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { drawPanel } from '../src/panel'
import type { PanelUi } from '../src/panel'
import { cursorOf, keys, NOW, onRow, screenOf, strip, style, withCursorOn } from './panel-harness'

const TALL = 'd24'
const OTHER_TALL = 'd13'
const points = Array.from({ length: 9 }, (_, n) => ({ name: `Rule ${n + 1}`, text: 'Long words. '.repeat(12) }))

const URL_POINT = { name: 'Where', text: `https://example.com/${'a'.repeat(120)}/the-end` }

function panelWith(rowIds: string[] | null, shownPoints = points, width = 80) {
  const s = demoState(NOW)
  const items = s.ledger.items
    .filter(i => rowIds === null || rowIds.includes(i.id))
    .map(i => ([TALL, OTHER_TALL].includes(i.id) ? { ...i, points: shownPoints } : i))
  const screen = screenOf({
    view: sessionView({ ...s, ledger: { ...s.ledger, items } }, NOW, SETTLED_MS, NO_HOLDS),
  })
  const draw = (ui: PanelUi) => {
    const { lines, rowScroll } = drawPanel(screen, ui, width, NOW, style, 20)

    return { ui: { ...ui, rowScroll }, shown: lines.map(strip).join('\n') }
  }
  const press = (from: PanelUi, key: string, times = 1) => {
    let at = draw(from)
    for (let n = 0; n < times; n++) at = draw(keys(screen, at.ui, key))

    return at
  }

  return { draw, press }
}

test('in a question taller than the panel, ↑ shows its title and first point before it leaves the row, and ↓ goes back', () => {
  const { draw, press } = panelWith(null)
  const rest = draw(onRow({ id: TALL }))
  expect(rest.shown).toContain('Reply')
  expect(rest.shown).toContain('↑↓ scroll')
  expect(rest.shown).not.toContain('1. Rule 1')

  const { above } = rest.ui.rowScroll
  const top = press(rest.ui, 'up', above)
  expect(cursorOf(top.ui)).toBe(TALL)
  expect(top.shown).toContain('Are these four gesture rules right?')
  expect(top.shown).toContain('1. Rule 1')
  expect(press(top.ui, 'down', above).shown).toBe(rest.shown)
  expect(press(top.ui, 'left').shown).toContain('Reply')

  expect(cursorOf(press(top.ui, 'up').ui)).not.toBe(TALL)
  expect(cursorOf(press(rest.ui, 'down').ui)).not.toBe(TALL)
  expect(cursorOf(press(rest.ui, 'k').ui)).not.toBe(TALL)
})

test('a row the cursor moves to on its own starts on its buttons, however far the last one was scrolled', () => {
  const { draw, press } = panelWith(null)
  const scrolled = press(onRow({ id: TALL }), 'up', 8)
  const moved = draw(withCursorOn(scrolled.ui, OTHER_TALL))

  expect(moved.shown).toBe(draw(onRow({ id: OTHER_TALL })).shown)
  expect(moved.shown).toContain('Reply')
})

test('when the tall question is the only row, ↑ stops at its title', () => {
  const { draw, press } = panelWith([TALL])
  const { above } = draw(onRow({ id: TALL })).ui.rowScroll
  const top = press(onRow({ id: TALL }), 'up', above)

  expect(top.shown).toContain('1. Rule 1')
  expect(press(top.ui, 'up', 3).shown).toBe(top.shown)
})

test('a link longer than the panel keeps its end, over as many lines as it needs', () => {
  const { shown } = panelWith([TALL], [URL_POINT]).draw(onRow({ id: TALL }))
  const joined = shown.replace(/\s/g, '')

  expect(joined).toContain(URL_POINT.text)
})

test('at 60 columns the hints of a tall row leave out the scroll keys and keep the way to the help', () => {
  const { shown } = panelWith(null, points, 60).draw(onRow({ id: TALL }))

  expect(shown).toContain('? help')
  expect(shown).not.toContain('↑↓ scroll')
})
