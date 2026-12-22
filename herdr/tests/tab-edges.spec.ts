import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { noOpenPrsText } from '../../core/view/empty-tab'
import { RUNNING_MARK } from '../../core/view/help'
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

/** A Closed fold's first word, its count: the fold draws each word of its label as its own item. */
const FOLD_COUNT = /^\d+\u00a0$/

test('with no open PR, the no-open-PRs line, the older-PRs line and the Closed fold start at one left edge', () => {
  const lines = linesOn('prs', withPrs(false))
  const fold = startOf(lines, `${closedCount()}\u00a0`)
  expect(startOf(lines, noOpenPrsText(false))).toBe(fold)
  expect(startOf(lines, OLDER)).toBe(fold)
})

test('the older-PRs line and the Closed fold start where a PR title starts', () => {
  const first = demoScreen().view.prs.drawn[0]
  if (!first) throw new Error('the demo draws no PR')
  const lines = linesOn('prs', withPrs(true))
  const title = startOf(lines, first.pr.title)
  expect(startOf(lines, OLDER)).toBe(title)
  expect(startOf(lines, `${closedCount()}\u00a0`)).toBe(title)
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
    const fold = lines.slice(noteAt).find(l => FOLD_COUNT.test(l.text))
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
    const foldAt = lines.findIndex(l => FOLD_COUNT.test(l.text))
    const fold = lines[foldAt]
    const first = lines.slice(foldAt + 1).find(l => l.text !== 'closed')
    if (!fold || !first) throw new Error(`no unfolded Closed list on ${tab}`)
    expect(first.x, tab).toBe(fold.x)
    const inner = lines.slice(foldAt + 1).find(l => l.x > fold.x && l.text !== 'closed' && !AGE.test(l.text))
    if (!inner) throw new Error(`no Closed line on ${tab} draws past its mark`)
    const earlier = lines.find(l => /^Show \d+ earlier/.test(l.text))
    if (earlier) expect(earlier.x, tab).toBe(inner.x)

    return inner.x - fold.x
  })

  expect(Math.min(...steps)).toBeGreaterThan(0)
  expect(new Set(steps).size).toBe(1)
})

test('an empty Asks or Finds tab’s title has growing room on each side that differs only in its least width, whether its running mark shows or hides, and the room after it never narrows below the gap and the mark', () => {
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
  const textUnder = (n: Painted): string => (n.text ?? '') + n.kids.map(textUnder).join('')
  for (const { tab, change } of cases) {
    const sides = (['fresh', 'checking'] as const).map(is => {
      const screen = demoScreen()
      const view = change(screen.view)
      const checked = { ...view, sync: { ...view.sync, ledger: { is } } }
      const { placed } = layoutAtRest(tabBlocks({ ...screen, view: checked }, uiOn(tab, {})))
      const title = [...placed.keys()].find(
        n => n.style.isSemibold === true && /^(Nothing needed|No findings yet)$/.test(n.text ?? ''),
      )
      const [before, at, after, ...more] = title?.parent?.kids ?? []
      if (!title || !before || !after || at !== title || more.length > 0)
        throw new Error(`no title between two spaces on the empty ${tab} tab`)
      expect([before.style.isGrowing, after.style.isGrowing], `${tab} ${is}`).toEqual([true, true])
      expect({ ...before.style, minW: 0 }, `${tab} ${is}`).toEqual({ ...after.style, minW: 0 })
      expect(before.style.minW ?? 0, `${tab} ${is}`).toBe(0)
      const [gap] = after.kids
      expect(after.style.minW, `${tab} ${is}`).toBe((gap?.style.pl ?? 0) + (gap?.kids[0]?.style.w ?? 0))
      expect(textUnder(after), `${tab} ${is}`).toBe(is === 'checking' ? RUNNING_MARK : '')

      return JSON.stringify([before.style, after.style])
    })
    expect(new Set(sides).size, tab).toBe(1)
  }
})
