import { expect, test } from 'bun:test'
import { closeItem } from '../../core/domain/ledger-close'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { drawPanel, INITIAL_UI, render } from '../src/panel'
import type { PanelScreen, PanelUi, Style } from '../src/panel'
import { cursorOf, keys, NOW, onRow, screenOf, strip, style, text } from './panel-harness'

const OLDER = 'Older PRs from before this session are not listed.'

function columnOf(lines: string[], pattern: RegExp): number {
  const line = lines.find(l => pattern.test(l))
  if (line === undefined) throw new Error(`no line matches ${pattern}`)

  return line.search(pattern)
}

const prTab = (screen: PanelScreen) => text(screen, { ...INITIAL_UI, tab: 'prs' }, 100).split('\n')

test('with open PRs, the older PRs line starts at the column of a PR’s number', () => {
  const demo = screenOf()
  const lines = prTab({ ...demo, view: { ...demo.view, prs: { ...demo.view.prs, olderText: OLDER } } })
  const numberAt = columnOf(lines, /#\d+ /)

  expect(columnOf(lines, /Older PRs/)).toBe(numberAt)
})

test('a PR’s section headings start at its number, and Other PRs starts where the order’s title does', () => {
  const s = demoState(NOW)
  const prOrder = {
    refs: ['acme/visor#29', 'acme/visor#33'],
    label: 'Merge in this order',
    why: '#33 builds on #29.',
    statuses: null,
    dismissed: [],
    by: 'omp',
    at: NOW - 120_000,
  }
  const view = sessionView({ ...s, ledger: { ...s.ledger, prOrder } }, NOW, SETTLED_MS, NO_HOLDS)
  const lines = prTab(screenOf({ view }))
  const headingAt = lines.findIndex(l => /Review threads/.test(l))
  const owner = lines.slice(0, headingAt).findLast(l => /#\d+ /.test(l))
  if (owner === undefined) throw new Error('no PR above its Review threads')

  expect(lines[headingAt]?.search(/Review threads/)).toBe(owner.search(/#\d+ /))
  expect(columnOf(lines, /Other PRs/)).toBe(columnOf(lines, /Merge in this order/))
})

test('a new row’s title keeps its tint as the row settles, while a settled row that is not new takes none', () => {
  const s = demoState(NOW)
  const settled = sessionView(
    { ...s, ledger: closeItem(s.ledger, 'd11', { how: 'dismissed', outcome: 'dismissed' }, NOW) },
    NOW,
    SETTLED_MS,
    { ...NO_HOLDS, shownSince: NOW },
  )
  const tinted: Style = { ...style, tint: (tone, _share, shown) => `<${tone}>${shown}` }
  const titleTint = (screen: PanelScreen, ui: PanelUi) =>
    render(screen, ui, 120, NOW, tinted).some(l => /<key>.*Dismiss a glance with a pinch/.test(l))
  const isNew = { ...INITIAL_UI, newRows: { d11: { tab: 'needsYou', shownAt: NOW } } }

  expect(titleTint(screenOf(), isNew)).toBe(true)
  expect(titleTint(screenOf({ view: settled }), isNew)).toBe(true)
  expect(titleTint(screenOf({ view: settled }), INITIAL_UI)).toBe(false)
})

test('in a question taller than the panel, ↑ shows its first point and title before it leaves the row, and ↓ goes back', () => {
  const s = demoState(NOW)
  const points = Array.from({ length: 9 }, (_, n) => ({ name: `Rule ${n + 1}`, text: 'Long words. '.repeat(12) }))
  const items = s.ledger.items.map(i => (i.id === 'd24' ? { ...i, points } : i))
  const screen = screenOf({
    view: sessionView({ ...s, ledger: { ...s.ledger, items } }, NOW, SETTLED_MS, NO_HOLDS),
  })
  const draw = (ui: PanelUi) => {
    const { lines, rowScroll } = drawPanel(screen, ui, 80, NOW, style, 20)

    return { ui: { ...ui, rowScroll }, shown: lines.map(strip).join('\n') }
  }
  const press = (from: PanelUi, key: string, times: number) => {
    let at = draw(from)
    for (let n = 0; n < times; n++) at = draw(keys(screen, at.ui, key))

    return at
  }
  const rest = draw(onRow({ id: 'd24' }))
  expect(rest.shown).toContain('Reply')
  expect(rest.shown).toContain('↑↓ scroll')
  expect(rest.shown).not.toContain('1. Rule 1')

  const { above } = rest.ui.rowScroll
  const top = press(rest.ui, 'up', above)
  expect(cursorOf(top.ui)).toBe('d24')
  expect(top.shown).toContain('Are these four gesture rules right?')
  expect(top.shown).toContain('1. Rule 1')

  expect(press(top.ui, 'down', above).shown).toBe(rest.shown)
  expect(press(top.ui, 'left', 1).shown).toContain('Reply')
  expect(cursorOf(press(top.ui, 'up', 1).ui)).not.toBe('d24')
  expect(cursorOf(press(rest.ui, 'k', 1).ui)).not.toBe('d24')
  expect(cursorOf(press(rest.ui, 'down', 1).ui)).not.toBe('d24')
})
