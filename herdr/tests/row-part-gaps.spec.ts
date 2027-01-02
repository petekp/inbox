import './gpui-stand-in'
import { expect, setDefaultTimeout, test } from 'bun:test'
import { rowKeyPlan } from '../../core/view/action-plan'
import { openRowColumns } from '../../core/view/layout'
import { isSteppedIn, partPairs, partPt, rowParts } from '../../core/view/row-parts'
import type { AnswersForm, RowPart } from '../../core/view/row-parts'
import { DOT } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import { baseIdOf, caseName, caseRow, commandCases, rowCases } from '../../tests/row-part-cases'
import type { RowCase } from '../../tests/row-part-cases'
import { allOf } from './gpui-stand-in'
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

function answersOf(row: RowView, isWide: boolean): AnswersForm | null {
  const { options, answerRow, connector } = rowKeyPlan(row, false)
  if (connector === null) return null
  if (connector === 'results') return { is: 'side by side', hasReason: false }
  if (answerRow && isWide) return { is: 'side by side', hasReason: answerRow.recLine !== null }

  return { is: 'stacked', hasNotes: options.map(o => o.note !== null) }
}

const isIn = (n: Painted, box: Painted): boolean => {
  for (let up: Painted | null = n; up; up = up.parent) if (up === box) return true
  return false
}

function topOf(buttonId: string, placed: ReturnType<typeof layoutAtRest>['placed']): number {
  const node = [...placed.keys()].find(n => n.id === `button ${buttonId}`)
  const box = node && placed.get(node)
  if (!box) throw new Error(`the button ${buttonId} is not drawn`)

  return box.top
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

function drawnParts(c: RowCase): { gaps: number[]; lefts: number[] } {
  const row = rowOf(c)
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
    ...(rest ? flow(rest).flatMap(n => (n === panel ? flow(n).flatMap(part => flow(part)) : [n])) : []),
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
  const row = rowOf(c)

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
  const { connector } = rowKeyPlan(rowOf(c), false)

  return MARK_W + (isSteppedIn(part, connector) ? step : 0) + (isUnderButton ? BUTTON_LABEL_X : 0)
}

test('each part of an open question, task and finding sits partGap under the part above, wide and narrow', () => {
  const cases = [...rowCases(), ...commandCases()]

  expect(cases.map(c => ({ name: caseName(c), gaps: drawnParts(c).gaps }))).toEqual(
    cases.map(c => ({ name: caseName(c), gaps: expectedGaps(c) })),
  )
})

test('the text that explains an open row starts at its title’s left edge, and its answers and buttons one step in only when a connector leads to them', () => {
  const cases = [...rowCases(), ...commandCases()]

  expect(cases.map(c => ({ name: caseName(c), lefts: drawnParts(c).lefts }))).toEqual(
    cases.map(c => ({
      name: caseName(c),
      lefts: plannedParts(c)
        .slice(1)
        .map(part => expectedLeft(part, c)),
    })),
  )
})

test('buttons on a connector that do not fit one line wrap, each line at one left edge on a branch of its own', () => {
  const [results] = rowCases(['task']).filter(c => c.results && !c.typing)
  if (!results) throw new Error('no case has results')
  const row = rowOf(results)
  const view = { ...screen.view, needsYou: { ...screen.view.needsYou, questions: [], tasks: [row] } }
  const blocks = tabBlocks({ ...screen, view }, uiOn('needsYou', { selected: row.id }))
  const [block] = blocks.flatMap(b => (b.kind === 'row' ? [b] : []))
  const buttons = block?.buttons ?? []
  const drawnAt = (room: number) => {
    const widths = Object.fromEntries(buttons.map(b => [`answer ${b.id}`, ANSWER_W]))
    const { placed } = layoutAtRest(blocks, widths, room)
    const [first] = placed.keys()
    const arms = first ? allOf(rootOf(first)).filter(n => n.style.isAbsolute && n.style.h === 1) : []

    return { arms: arms.length, lines: new Set(buttons.map(b => topOf(b.id, placed))).size }
  }

  expect(drawnAt(WIDE_ROOM)).toEqual({ arms: 2, lines: 2 })
  expect(drawnAt(NARROW_ROOM)).toEqual({ arms: buttons.length, lines: buttons.length })
})

test('a review thread’s fold note draws each of its parts on its own, so its lines break between parts and never at a dot', () => {
  const blocks = tabBlocks(demoScreen(), uiOn('prs'))
  const note = blocks.flatMap(b => (b.kind === 'row' && b.feedback?.text.includes(DOT) ? [b.feedback.text] : []))[0]!
  const texts = [...layoutAtRest(blocks).placed.keys()].map(n => n.text)

  expect(texts).not.toContain(note)
  expect(texts).toEqual(expect.arrayContaining(note.split(DOT)))
})
