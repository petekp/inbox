import { expect, test } from 'bun:test'
import { closeItem } from '../../core/domain/ledger-close'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { INITIAL_UI, render } from '../src/panel'
import type { PanelScreen, PanelUi, Style } from '../src/panel'
import { NOW, screenOf, style, text } from './panel-harness'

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

test('a new row’s title keeps its tint as the row settles, its mark takes its own, and a settled row that is not new takes none', () => {
  const s = demoState(NOW)
  const settled = sessionView(
    { ...s, ledger: closeItem(s.ledger, 'd11', { how: 'dismissed', outcome: 'dismissed' }, NOW) },
    NOW,
    SETTLED_MS,
    { ...NO_HOLDS, shownSince: NOW },
  )
  const tinted: Style = { ...style, tint: (tone, _share, shown) => `<${tone}>${shown}` }
  const tintsOf = (screen: PanelScreen, ui: PanelUi) => {
    const line = render(screen, ui, 120, NOW, tinted).find(l => l.includes('Dismiss a glance with a pinch'))
    if (!line) throw new Error('Missing the question title')
    return { title: /<key>[^<]*Dismiss a glance with a pinch/.test(line), all: line.match(/<key>/g)?.length ?? 0 }
  }
  const isNew = { ...INITIAL_UI, newRows: { d11: { tab: 'needsYou', shownAt: NOW } } }

  expect(tintsOf(screenOf(), isNew)).toEqual({ title: true, all: 2 })
  expect(tintsOf(screenOf({ view: settled }), isNew)).toEqual({ title: true, all: 1 })
  expect(tintsOf(screenOf({ view: settled }), INITIAL_UI)).toEqual({ title: false, all: 0 })
})
