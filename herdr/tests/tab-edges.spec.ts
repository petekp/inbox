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

test('an empty Asks or Finds tab’s title is one element a word, so no line breaks inside one, and its running mark takes no width, so the words alone stand at the centre', () => {
  const textUnder = (n: Painted): string => (n.text ?? '') + n.kids.map(textUnder).join('')
  for (const tab of ['needsYou', 'findings'] as const)
    for (const isRunning of [false, true]) {
      const empty = { title: 'All caught up', hint: null, under: null, titleMark: { isRunning }, titleEnd: '' }
      const { placed } = layoutAtRest([emptyBlock(tab, empty)])
      const title = [...placed.keys()].find(n => n.text === 'All')?.parent
      const words = title?.kids.slice(0, -1) ?? []
      const mark = title?.kids.at(-1)
      expect(words.map(textUnder), `${tab} ${isRunning}`).toEqual(['All', ' caught', ' up'])
      expect([mark?.style.w, mark && textUnder(mark)], `${tab} ${isRunning}`).toEqual([
        0,
        isRunning ? RUNNING_MARK : '',
      ])
      expect(title?.parent?.kids.length, `${tab} ${isRunning}`).toBe(1)
    }
})
