import './gpui-stand-in'
import { expect, test } from 'bun:test'
import type { Block } from '../src/blocks'

const { framesOf } = await import('./frames')
const { FRAME_MS } = await import('../../core/view/springs')
type Step = import('./frames').Step
const { tabBlocks } = await import('../src/draw')
const { ALL, asks, demoScreen, uiOn } = await import('./fixtures')

function asksIn(order: string[], selected: string | null = null): Block[] {
  const screen = demoScreen()
  const view = screen.view
  const questions = order.flatMap(id => view.needsYou.questions.filter(r => r.id === id))

  return tabBlocks(
    { ...screen, view: { ...view, needsYou: { ...view.needsYou, questions } } },
    uiOn('needsYou', { selected }),
  )
}

const SELECTED_AT = 600

type Move = 'leaves' | 'moves'

const goes: Record<Move, (selected: string | null) => Block[]> = {
  leaves: selected => asks(['d12'], selected),
  moves: selected => asksIn(['d12', 'd13', 'd11', 'd15'], selected),
}
const listed: Record<Move, (selected: string | null) => Block[]> = {
  leaves: selected => asks(['d11', 'd12'], selected),
  moves: selected => asksIn(ALL, selected),
}

function panelLinesOf(move: Move): Set<string> {
  const textsOf = (blocks: Block[]) =>
    framesOf([[0, blocks]])
      .rest.lines.filter(l => l.block === 'd11')
      .map(l => l.text)
  const closed = new Set(textsOf(listed[move](null)))

  return new Set(textsOf(listed[move]('d11')).filter(text => !closed.has(text)))
}

test.each<[Move, number]>([
  ['leaves', 616],
  ['moves', 616],
  ['leaves', 970],
  ['moves', 970],
])(
  'a row the selection opens that %s at %p ms fades its panel out from where it is, so its growing box cuts no line of it',
  (move, goesAt) => {
    const opens: Step[] = [
      [0, listed[move](null)],
      [SELECTED_AT, listed[move]('d11'), 'input'],
    ]
    const { shown, cuts } = framesOf([...opens, [goesAt, goes[move]('d11')]], 1800)
    const panelLines = panelLinesOf(move)
    const inPanel = (lines: typeof shown) =>
      lines.filter(s => s.block === 'd11' && panelLines.has(s.text) && s.at > SELECTED_AT)
    const keyOf = (s: { at: number; text: string }) => `${s.at} ${s.text}`
    const staying = new Map(inPanel(framesOf(opens, 1800).shown).map(s => [keyOf(s), s.opacity]))
    const going = inPanel(shown)
    const leftAt = going.find(s => s.at >= goesAt)?.at ?? Infinity
    const lastOf = new Map<string, number>()
    const brighter = going.flatMap(s => {
      const before = lastOf.get(s.text)
      lastOf.set(s.text, s.opacity)
      const isBrighterThanStaying = s.at >= leftAt && s.opacity > (staying.get(keyOf(s)) ?? 1) + 0.01
      const brightens = s.at > leftAt && before !== undefined && s.opacity > before + 0.01
      return isBrighterThanStaying || brightens ? [s] : []
    })
    const panelCuts = cuts.filter(c => c.at > SELECTED_AT && c.box.startsWith('panel d11'))
    expect(panelLines.size).toBeGreaterThan(3)
    expect(leftAt - goesAt).toBeLessThan(FRAME_MS)
    expect({ brighter, panelCuts }).toEqual({ brighter: [], panelCuts: [] })
  },
)
