import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { RUNNING_MARK } from '../../core/view/help'
import type { ShownTab } from '../../core/view/tabs'
import type { SessionView } from '../../core/view/session-view'
import type { Painted } from './gpui-stand-in'
import { demoScreen, uiOn } from './fixtures'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')
const { emptyBlock } = await import('../src/blocks')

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

const withOnePr = (view: SessionView) => ({
  ...view,
  prs: { ...view.prs, drawn: view.prs.drawn.slice(0, 1), olderText: OLDER },
})

test('the older-PRs line starts where a PR title starts', () => {
  const first = demoScreen().view.prs.drawn[0]
  if (!first) throw new Error('the demo draws no PR')
  const lines = linesOn('prs', withOnePr)
  expect(startOf(lines, OLDER)).toBe(startOf(lines, first.pr.title))
})

test('an empty Asks or Finds tab’s centred title has growing room on each side that differs only in its least width, whether its running mark shows or hides, and the room after it never narrows below the gap and the mark', () => {
  const textUnder = (n: Painted): string => (n.text ?? '') + n.kids.map(textUnder).join('')
  for (const tab of ['needsYou', 'findings'] as const) {
    const sides = (['fresh', 'checking'] as const).map(is => {
      const text = { title: 'All caught up', hint: null }
      const empty = { ...text, under: null, titleMark: { isRunning: is === 'checking' }, titleEnd: '' }
      const { placed } = layoutAtRest([emptyBlock(tab, empty)])
      const title = [...placed.keys()].find(n => n.text === text.title)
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
