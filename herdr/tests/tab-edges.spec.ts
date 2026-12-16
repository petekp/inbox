import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { noOpenPrsText } from '../../core/view/empty-tab'
import type { ShownTab } from '../../core/view/tabs'
import type { SessionView } from '../../core/view/session-view'
import type { Painted } from './gpui-stand-in'
import { demoScreen, uiOn } from './fixtures'
import type { FoldKind } from '../../types'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')

const OLDER = 'Older PRs from before this session are not listed.'

const xOf = (n: Painted): number => {
  let x = 0
  for (let up: Painted | null = n; up; up = up.parent)
    x += (up.style.ml ?? 0) + (up.style.pl ?? 0) + (up.style.left ?? 0)
  return x
}

function linesOn(tab: ShownTab, change: (view: SessionView) => SessionView): { text: string; x: number }[] {
  const screen = demoScreen()
  const { placed } = layoutAtRest(tabBlocks({ ...screen, view: change(screen.view) }, uiOn(tab, {})))

  return [...placed.keys()].flatMap(node => (node.text === null ? [] : [{ text: node.text, x: xOf(node) }]))
}

function startOf(lines: { text: string; x: number }[], text: string, from = 0): number {
  const at = lines.findIndex((l, n) => n >= from && l.text.startsWith(text))
  const line = lines[at]
  if (!line) throw new Error(`"${text}" is not drawn`)
  return line.x
}

const withPrs = (hasOpenPr: boolean) => (view: SessionView) => ({
  ...view,
  prs: { ...view.prs, drawn: hasOpenPr ? view.prs.drawn.slice(0, 1) : [], olderText: OLDER },
})

const AGE = /^(\d+[smhd]|just now)$/

const closedCount = () => demoScreen().view.prs.closed.length

test('with no open PR, the no-open-PRs line, the older-PRs line and the Closed fold start at one left edge', () => {
  const lines = linesOn('prs', withPrs(false))
  const fold = startOf(lines, `${closedCount()} closed`)
  expect(startOf(lines, noOpenPrsText(false))).toBe(fold)
  expect(startOf(lines, OLDER)).toBe(fold)
})

test('the older-PRs line and the Closed fold start where a PR title starts', () => {
  const first = demoScreen().view.prs.drawn[0]
  if (!first) throw new Error('the demo draws no PR')
  const lines = linesOn('prs', withPrs(true))
  const title = startOf(lines, first.pr.title)
  expect(startOf(lines, OLDER)).toBe(title)
  expect(startOf(lines, `${closedCount()} closed`)).toBe(title)
})

test('an empty Asks or Finds group’s note starts at the left edge of its Closed fold', () => {
  const cases = [
    {
      tab: 'needsYou' as const,
      change: (v: SessionView) => ({ ...v, needsYou: { ...v.needsYou, tasks: [] } }),
      note: 'No open tasks',
    },
    {
      tab: 'findings' as const,
      change: (v: SessionView) => ({
        ...v,
        findings: { ...v.findings, rows: v.findings.rows.filter(r => r.finding?.kind !== 'issue') },
      }),
      note: 'No open issues',
    },
  ]
  for (const { tab, change, note } of cases) {
    const lines = linesOn(tab, change)
    const noteAt = lines.findIndex(l => l.text.startsWith(note))
    const fold = lines.slice(noteAt).find(l => / closed/.test(l.text))
    if (!fold) throw new Error(`no Closed fold under "${note}"`)
    expect(startOf(lines, note), tab).toBe(fold.x)
  }
})

test('an unfolded Closed list’s marks start at its fold, and its outcomes and Show earlier one mark further in, in every tab', () => {
  const unfolded: FoldKind[] = ['question', 'task', 'issue', 'opportunity', 'pr']
  const steps = (['needsYou', 'findings', 'prs'] as const).map(tab => {
    const screen = demoScreen()
    const { placed } = layoutAtRest(tabBlocks(screen, uiOn(tab, { unfolded })))
    const lines = [...placed.keys()].flatMap(node => (node.text === null ? [] : [{ text: node.text, x: xOf(node) }]))
    const foldAt = lines.findIndex(l => /^\d+ closed/.test(l.text))
    const fold = lines[foldAt]
    const first = lines[foldAt + 1]
    if (!fold || !first) throw new Error(`no unfolded Closed list on ${tab}`)
    expect(first.x, tab).toBe(fold.x)
    const inner = lines.slice(foldAt + 1).find(l => l.x > fold.x && !AGE.test(l.text))
    if (!inner) throw new Error(`no Closed line on ${tab} draws past its mark`)
    const earlier = lines.find(l => /^Show \d+ earlier/.test(l.text))
    if (earlier) expect(earlier.x, tab).toBe(inner.x)

    return inner.x - fold.x
  })

  expect(Math.min(...steps)).toBeGreaterThan(0)
  expect(new Set(steps).size).toBe(1)
})

test('an empty Asks or Finds tab’s title has as much room before it as its running mark takes after it, so the title sits at the centre', () => {
  const cases = [
    {
      tab: 'needsYou' as const,
      change: (v: SessionView) => ({
        ...v,
        needsYou: { ...v.needsYou, count: 0, questions: [], tasks: [], closed: { questions: [], tasks: [] } },
      }),
    },
    {
      tab: 'findings' as const,
      change: (v: SessionView) => ({ ...v, findings: { ...v.findings, count: 0, rows: [], closed: [] } }),
    },
  ]
  for (const { tab, change } of cases) {
    const screen = demoScreen()
    const { placed } = layoutAtRest(tabBlocks({ ...screen, view: change(screen.view) }, uiOn(tab, {})))
    const title = [...placed.keys()].find(n => n.style.isSemibold === true && n.parent?.style.isCentered === true)
    const row = title?.parent
    if (!title || !row) throw new Error(`no centred title on the empty ${tab} tab`)
    const at = row.kids.indexOf(title)
    const room = (kids: Painted[]) => kids.reduce((sum, k) => sum + (k.style.w ?? 0), 0)
    expect(room(row.kids.slice(0, at)), tab).toBe(room(row.kids.slice(at + 1)))
  }
})
