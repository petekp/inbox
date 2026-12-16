import { expect, test } from 'bun:test'
import { INITIAL_UI } from '../src/panel'
import type { PanelScreen } from '../src/panel'
import { screenOf, text } from './panel-harness'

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
