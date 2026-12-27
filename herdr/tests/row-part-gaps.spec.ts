import './gpui-stand-in'
import { expect, setDefaultTimeout, test } from 'bun:test'
import { rowKeyPlan } from '../../core/view/action-plan'
import { openRowColumns } from '../../core/view/layout'
import { isSteppedIn, partPairs, partPt, rowParts } from '../../core/view/row-parts'
import type { AnswersForm, RowPart } from '../../core/view/row-parts'
import { DOT } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import { caseName, caseRow, rowCases } from '../../tests/row-part-cases'
import type { RowCase } from '../../tests/row-part-cases'
import type { Painted } from './gpui-stand-in'
import { demoScreen, uiOn } from './fixtures'

const { layoutAtRest } = await import('./frames')
const { tabBlocks } = await import('../src/draw')
const { edgesOf } = await import('./box-edges')
const { BUTTON_LABEL_X, EDGE, LINE_HEIGHT, MARK_W } = await import('../src/paint-theme')

setDefaultTimeout(60_000)

const ANSWER_W = 60
const WIDE_ROOM = 1000
const NARROW_ROOM = 100
const BASE_ID = { question: 'd12', task: 'd14', finding: 'd23' } as const

function answersOf(row: RowView, isWide: boolean): AnswersForm | null {
  const { options, answerRow } = rowKeyPlan(row, false)
  if (options.length === 0) return null
  if (answerRow && isWide) return { is: 'side by side', hasReason: answerRow.recLine !== null }

  return { is: 'stacked', hasNotes: options.map(o => o.note !== null) }
}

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

function drawnParts(c: RowCase): { gaps: number[]; lefts: number[] } {
  const screen = demoScreen()
  const all = [...screen.view.needsYou.questions, ...screen.view.needsYou.tasks, ...screen.view.findings.rows]
  const row = caseRow(
    c,
    all.find(r => r.id === BASE_ID[c.kind])!,
    screen.now,
  )
  const list = { question: 'questions', task: 'tasks', finding: null }[c.kind]
  const view = list
    ? { ...screen.view, needsYou: { ...screen.view.needsYou, questions: [], tasks: [], [list]: [row] } }
    : { ...screen.view, findings: { ...screen.view.findings, rows: [row] } }
  const tab = c.kind === 'finding' ? 'findings' : 'needsYou'
  const ui = uiOn(tab, { selected: row.id, typing: c.typing ? row.id : null })
  const widths = Object.fromEntries(rowKeyPlan(row, false).options.map((_, n) => [`answer ${row.id} ${n}`, ANSWER_W]))
  const { placed } = layoutAtRest(tabBlocks({ ...screen, view }, ui), widths, c.isWide ? WIDE_ROOM : NARROW_ROOM)
  const nodes = [...placed.keys()]
  const flow = (n: Painted) => n.kids.filter(k => !k.style.isAbsolute)
  const panel = nodes.find(n => n.id === `panel ${row.id}`)
  const rest = nodes.find(n => panel !== undefined && n.kids.includes(panel))
  const parts = [
    nodes.find(n => n.id === `title ${row.id}`)!,
    ...(rest ? flow(rest).flatMap(n => (n === panel ? flow(n) : [n])) : []),
  ]
  const top = (n: Painted) => placed.get(n)!.top + (n.style.pt ?? 0)
  const bottom = (n: Painted) => placed.get(n)!.top + placed.get(n)!.height - (n.style.pb ?? 0)

  const below = parts.slice(1)
  const gaps = below.flatMap((n, i) => {
    const above = parts[i]
    return above ? [top(n) - bottom(above)] : []
  })

  return { gaps, lefts: leftsOf(below) }
}

function plannedParts(c: RowCase): RowPart[] {
  const screen = demoScreen()
  const all = [...screen.view.needsYou.questions, ...screen.view.needsYou.tasks, ...screen.view.findings.rows]
  const row = caseRow(
    c,
    all.find(r => r.id === BASE_ID[c.kind])!,
    screen.now,
  )

  return rowParts(row, {
    answers: answersOf(row, c.isWide),
    hasTitleStatus: c.feedback === 'above',
    hasStatus: false,
    hasButtons: true,
    isTyping: c.typing,
    hasResult: c.feedback === 'under',
    hasCopy: false,
  })
}

const expectedGaps = (c: RowCase) => partPairs(plannedParts(c)).map(([above, below]) => partPt(above, below))

function expectedLeft(part: RowPart, c: RowCase): number {
  const { step } = openRowColumns(c.isWide ? WIDE_ROOM : NARROW_ROOM)
  const isUnderButton = part === 'note' || part === 'reason'

  return MARK_W + (isSteppedIn(part) ? step : 0) + (isUnderButton ? BUTTON_LABEL_X : 0)
}

test('each part of an open question, task and finding sits partGap under the part above, wide and narrow', () => {
  const cases = rowCases()

  expect(cases.map(c => ({ name: caseName(c), gaps: drawnParts(c).gaps }))).toEqual(
    cases.map(c => ({ name: caseName(c), gaps: expectedGaps(c) })),
  )
})

test('the text that explains an open row starts at its title’s left edge, and its answers and buttons one step in', () => {
  const cases = rowCases()

  expect(cases.map(c => ({ name: caseName(c), lefts: drawnParts(c).lefts }))).toEqual(
    cases.map(c => ({
      name: caseName(c),
      lefts: plannedParts(c)
        .slice(1)
        .map(part => expectedLeft(part, c)),
    })),
  )
})

test('a review thread’s fold note draws each of its parts on its own, so its lines break between parts and never at a dot', () => {
  const blocks = tabBlocks(demoScreen(), uiOn('prs'))
  const note = blocks.flatMap(b => (b.kind === 'row' && b.feedback?.text.includes(DOT) ? [b.feedback.text] : []))[0]!
  const texts = [...layoutAtRest(blocks).placed.keys()].map(n => n.text)

  expect(texts).not.toContain(note)
  expect(texts).toEqual(expect.arrayContaining(note.split(DOT)))
})

test('milestones that draw only their name sit the same distance apart', () => {
  const screen = demoScreen()
  const page = screen.view.statusPage
  const ahead = page.goal?.milestones.at(-1)
  if (!page.goal || !ahead) throw new Error('the demo has no open milestone')
  const names = ['One', 'Two', 'Three', 'Four', 'Five']
  const milestones = names.map((name, n) => ({
    ...ahead,
    startsLater: false,
    foldCount: 0,
    rows: [],
    text: null,
    id: `pitch-${n}`,
    name,
    line: n < names.length - 1 ? ('continues' as const) : null,
  }))
  const view = { ...screen.view, statusPage: { ...page, goal: { ...page.goal, milestones } } }
  const { placed } = layoutAtRest(tabBlocks({ ...screen, view }, uiOn('overview')))
  const tops = names.map(name => {
    const node = [...placed.keys()].find(n => n.text === name)
    if (!node) throw new Error(`no line for ${name}`)
    return placed.get(node)?.top ?? NaN
  })
  const pitches = tops.slice(1).map((top, n) => top - (tops[n] ?? NaN))

  expect(pitches).toEqual(pitches.map(() => pitches[0] ?? NaN))
})
