import './gpui-stand-in'
import { expect, setDefaultTimeout, test } from 'bun:test'
import { partPairs, partPt, rowParts } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import { DOT } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import { baseIdOf, caseName, caseRow, commandCases, rowCases } from '../../tests/row-part-cases'
import type { RowCase } from '../../tests/row-part-cases'
import type { RowBlock } from '../src/blocks'
import { reasonsId } from '../src/control-lines'
import type { Painted } from './gpui-stand-in'
import { demoScreen, uiOn } from './fixtures'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')
const { edgesOf } = await import('./box-edges')
const { EDGE, LINE_HEIGHT, MARK_W } = await import('../src/paint-theme')

setDefaultTimeout(60_000)

const WIDE_ROOM = 1000
const NARROW_ROOM = 100

const isIn = (n: Painted, box: Painted): boolean => {
  for (let up: Painted | null = n; up; up = up.parent) if (up === box) return true
  return false
}

const rootOf = (n: Painted): Painted => (n.parent ? rootOf(n.parent) : n)

function leftsOf(parts: Painted[]): number[] {
  const [first] = parts
  if (!first) return []
  const fadingIn = parts.filter(part => part.style.opacity === 0)
  for (const part of fadingIn) part.style.opacity = 1
  const drawn = edgesOf(rootOf(first), LINE_HEIGHT)

  return parts.map(part => {
    const lefts = drawn
      .filter(({ node }) => isIn(node, part))
      .flatMap(({ node, left, inner }) => {
        const isFramed = node.box.borders.left > 0 && node.style.w !== 1
        const start = isFramed ? left : node.text !== null ? inner.left : null
        return start ?? []
      })

    return Math.min(...lefts) - EDGE
  })
}

const screen = demoScreen()

function rowOf(c: RowCase): RowView {
  const { needsYou, findings } = screen.view
  const base = [...needsYou.questions, ...needsYou.tasks, ...findings.rows].find(r => r.id === baseIdOf(c))
  if (!base) throw new Error(`the demo has no row ${baseIdOf(c)}`)

  return caseRow(c, base, screen.now)
}

const shownCases = () =>
  [...rowCases(), ...commandCases()].flatMap(c => [false, true].map(isAllShown => ({ c, isAllShown })))

type ShownCase = ReturnType<typeof shownCases>[number]

const nameOf = ({ c, isAllShown }: ShownCase) => `${caseName(c)}${isAllShown ? ', everything shown' : ''}`

function partsOf(c: RowCase, block: RowBlock): RowPart[] {
  const text = rowParts(rowOf(c), {
    answers: null,
    hasTitleStatus: c.feedback === 'above',
    hasStatus: false,
    hasButtons: false,
    isTyping: false,
    hasResult: false,
    hasCopy: false,
  })
  const controls = block.body.flatMap(l => (l.optionIds || l.part === 'reason' ? [l.part] : []))

  return [
    ...text,
    ...controls,
    ...(c.typing ? (['field'] as const) : []),
    ...(c.feedback === 'under' ? (['result'] as const) : []),
  ]
}

function drawnRow({ c, isAllShown }: ShownCase): { gaps: number[]; lefts: number[]; parts: RowPart[] } {
  const row = rowOf(c)
  const list = { question: 'questions', task: 'tasks', finding: null }[c.kind]
  const view = list
    ? { ...screen.view, needsYou: { ...screen.view.needsYou, questions: [], tasks: [], [list]: [row] } }
    : { ...screen.view, findings: { ...screen.view.findings, rows: [row] } }
  const tab = c.kind === 'finding' ? 'findings' : 'needsYou'
  const optionsShown = isAllShown ? [row.id, reasonsId(row.id)] : []
  const blocks = tabBlocks(
    { ...screen, view },
    uiOn(tab, { selected: row.id, typing: c.typing ? row.id : null, optionsShown }),
  )
  const block = blocks.find(b => b.id === row.id)
  if (block?.kind !== 'row') throw new Error(`${row.id} is not drawn`)
  const { placed } = layoutAtRest(blocks, {}, c.isWide ? WIDE_ROOM : NARROW_ROOM)
  const nodes = [...placed.keys()]
  const flow = (n: Painted) => n.kids.filter(k => !k.style.isAbsolute)
  const panel = nodes.find(n => n.id === `panel ${row.id}`)
  const rest = nodes.find(n => panel !== undefined && n.kids.includes(panel))
  const drawn = [
    nodes.find(n => n.id === `title ${row.id}`)!,
    ...(rest ? flow(rest).flatMap(n => (n === panel ? flow(n).flatMap(part => flow(part)) : [n])) : []),
  ]
  const top = (n: Painted) => placed.get(n)!.top + (n.style.pt ?? 0)
  const bottom = (n: Painted) =>
    placed.get(n)!.top + placed.get(n)!.height - (n.style.pb ?? 0) + Math.min(0, n.style.mb ?? 0)

  const below = drawn.slice(1)
  const gaps = below.flatMap((n, i) => {
    const above = drawn[i]
    return above ? [top(n) - bottom(above)] : []
  })

  return { gaps, lefts: leftsOf(below), parts: partsOf(c, block) }
}

test('each part of an open question, task and finding sits partGap under the part above, wide and narrow, folded and with everything shown', () => {
  const cases = shownCases().map(c => ({ name: nameOf(c), ...drawnRow(c) }))

  expect(cases.map(({ name, gaps }) => ({ name, gaps }))).toEqual(
    cases.map(({ name, parts }) => ({ name, gaps: partPairs(parts).map(([above, below]) => partPt(above, below)) })),
  )
})

test('everything in an open row starts at its title’s left edge, wide and narrow, folded and with everything shown', () => {
  const cases = shownCases().map(c => ({ name: nameOf(c), lefts: drawnRow(c).lefts }))

  expect(cases).toEqual(cases.map(({ name, lefts }) => ({ name, lefts: lefts.map(() => MARK_W) })))
})

test('a review thread’s fold note draws each of its parts on its own, so its lines break between parts and never at a dot', () => {
  const blocks = tabBlocks(demoScreen(), uiOn('prs'))
  const note = blocks.flatMap(b => (b.kind === 'row' && b.feedback?.text.includes(DOT) ? [b.feedback.text] : []))[0]!
  const texts = [...layoutAtRest(blocks).placed.keys()].map(n => n.text)

  expect(texts).not.toContain(note)
  expect(texts).toEqual(expect.arrayContaining(note.split(DOT)))
})
