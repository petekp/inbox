import { expect, test } from 'bun:test'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { INITIAL_UI } from '../src/panel'
import type { PanelScreen } from '../src/panel'
import { NOW, screenOf, text } from './panel-harness'
import type { FoldKind } from '../../types'

const OLDER = 'Older PRs from before this session are not listed.'

function columnOf(lines: string[], pattern: RegExp): number {
  const line = lines.find(l => pattern.test(l))
  if (line === undefined) throw new Error(`no line matches ${pattern}`)

  return line.search(pattern)
}

const prTab = (screen: PanelScreen) => text(screen, { ...INITIAL_UI, tab: 'prs' }, 100).split('\n')

test('an empty group’s note starts at the column of its Closed fold', () => {
  const demo = screenOf()
  const { needsYou, findings } = demo.view
  const cases = [
    {
      tab: 'needsYou' as const,
      view: { ...demo.view, needsYou: { ...needsYou, tasks: [] } },
      note: /No open tasks/,
    },
    {
      tab: 'findings' as const,
      view: { ...demo.view, findings: { ...findings, rows: findings.rows.filter(r => r.finding?.kind !== 'issue') } },
      note: /No open issues/,
    },
  ]
  for (const { tab, view, note } of cases) {
    const lines = text({ ...demo, view }, { ...INITIAL_UI, tab }, 100).split('\n')
    const noteAt = lines.findIndex(l => note.test(l))
    const fold = lines.slice(noteAt).find(l => /\d+ closed/.test(l))
    if (fold === undefined) throw new Error(`no Closed fold under ${note}`)

    expect(lines[noteAt]?.search(note), tab).toBe(fold.search(/\d+ closed/))
  }
})

test('with no open PR, No open PRs, the older PRs line and the Closed fold start in one column', () => {
  const demo = screenOf()
  const lines = prTab({ ...demo, view: { ...demo.view, prs: { ...demo.view.prs, drawn: [], olderText: OLDER } } })
  const foldAt = columnOf(lines, /\d+ closed/)

  expect(columnOf(lines, /No open PRs/)).toBe(foldAt)
  expect(columnOf(lines, /Older PRs/)).toBe(foldAt)
})

test('with open PRs, the older PRs line and the Closed fold start at the column of a PR’s number', () => {
  const demo = screenOf()
  const lines = prTab({ ...demo, view: { ...demo.view, prs: { ...demo.view.prs, olderText: OLDER } } })
  const numberAt = columnOf(lines, /#\d+ /)

  expect(columnOf(lines, /\d+ closed/)).toBe(numberAt)
  expect(columnOf(lines, /Older PRs/)).toBe(numberAt)
})

const textAt = (line: string) => line.search(/[^ │❯]/)

test('an unfolded Closed list’s lines and Show earlier start one step in from its fold, the same step in every tab', () => {
  const unfolded: FoldKind[] = ['question', 'task', 'issue', 'opportunity', 'pr']
  const steps = (['needsYou', 'findings', 'prs'] as const).map(tab => {
    const lines = text(screenOf(), { ...INITIAL_UI, tab, unfolded }, 100).split('\n')
    const foldAt = lines.findIndex(l => /\d+ closed/.test(l))
    const fold = lines[foldAt]
    const first = lines[foldAt + 1]
    if (fold === undefined || first === undefined) throw new Error(`no unfolded Closed list on ${tab}`)
    const earlier = lines.find(l => /Show \d+ earlier/.test(l))
    if (earlier !== undefined) expect(earlier.search(/Show/), tab).toBe(textAt(first))

    return textAt(first) - fold.search(/\d+ closed/)
  })

  expect(Math.min(...steps)).toBeGreaterThan(0)
  expect(new Set(steps).size).toBe(1)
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
