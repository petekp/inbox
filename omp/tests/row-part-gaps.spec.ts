import { expect, test } from 'bun:test'
import { rowKeyPlan } from '../../core/view/action-plan'
import { isSteppedIn, partPairs, partRows, rowParts } from '../../core/view/row-parts'
import type { AnswersForm, RowPart } from '../../core/view/row-parts'
import type { RowView } from '../../core/view/rows'
import { caseName, caseRow, rowCases } from '../../tests/row-part-cases'
import type { RowCase } from '../../tests/row-part-cases'
import { drawLine } from '../src/panel-draw'
import { entriesOf } from '../src/panel-entries'
import { INITIAL_UI } from '../src/panel'
import { pageStep } from '../src/panel-page'
import { linesOf } from '../src/panel-lines'
import { NOW, screenOf, strip, style, withCursorOn } from './panel-harness'

const WIDE = 200
const NARROW = 40
const BASE_ID = { question: 'd12', task: 'd14', finding: 'd23' } as const

function answersOf(row: RowView, isWide: boolean): AnswersForm | null {
  const { options, answerRow } = rowKeyPlan(row, true)
  if (options.length === 0) return null
  if (answerRow && isWide) return { is: 'side by side', hasReason: answerRow.recLine !== null }

  return { is: 'stacked', hasNotes: options.map(o => o.note !== null) }
}

function drawnCase(c: RowCase, row: RowView): string[] {
  const screen = screenOf()
  const list = { question: 'questions', task: 'tasks', finding: null }[c.kind]
  const view = list
    ? { ...screen.view, needsYou: { ...screen.view.needsYou, questions: [], tasks: [], [list]: [row] } }
    : { ...screen.view, findings: { ...screen.view.findings, rows: [row] } }
  const tab = c.kind === 'finding' ? 'findings' : 'needsYou'
  const ui = withCursorOn({ ...INITIAL_UI, tab, typing: c.typing ? row.id : null }, row.id)
  const shown = { ...screen, view }
  const line = linesOf(entriesOf(shown, ui, tab, NOW)).find(l => l.id === row.id)!
  const width = c.isWide ? WIDE : NARROW

  return drawLine(line, true, { screen: shown, ui, width, now: NOW, style, step: pageStep(width) })
}

const drawnBlankRows = (c: RowCase, row: RowView): number =>
  drawnCase(c, row)
    .slice(1)
    .filter(l => l.trim() === '').length

const START_OF: Partial<Record<RowPart, (row: RowView) => string | null | undefined>> = {
  holdsUp: row => row.holdsUpLine,
  context: row => row.contextLine,
  earlier: row => row.earlierLine?.lead,
  detail: row => row.detail,
  file: row => row.fileName,
  answer: row => rowKeyPlan(row, true).options[0]?.action.label,
  buttons: row => rowKeyPlan(row, true).keys.flatMap(k => (k.slot === 'action' ? [k.action.label] : []))[0],
}

function drawnLevels(c: RowCase, row: RowView): string[] {
  const [first = '', ...lines] = drawnCase(c, row).map(strip)
  const titleAt = first.indexOf(row.title.split(' ')[0] ?? row.title)

  return Object.entries(START_OF).flatMap(([part, startOf]) => {
    const start = startOf(row)?.split(' ')[0]
    const at = start ? lines.map(l => l.indexOf(start)).find(n => n >= 0) : undefined

    return at === undefined ? [] : [`${part} ${at > titleAt ? 'one step in' : 'at the title’s edge'}`]
  })
}

function expectedBlankRows(c: RowCase, row: RowView): number {
  const parts = rowParts(row, {
    answers: answersOf(row, c.isWide),
    hasTitleStatus: c.feedback === 'above',
    hasStatus: false,
    hasButtons: true,
    isTyping: c.typing,
    hasResult: c.feedback === 'under',
    hasCopy: false,
  })

  return partPairs(parts).reduce((n, [above, below]) => n + partRows(above, below, false), 0)
}

const baseCases = () => {
  const screen = screenOf()
  const bases = [...screen.view.needsYou.questions, ...screen.view.needsYou.tasks, ...screen.view.findings.rows]

  return rowCases().flatMap(c => {
    const base = bases.find(r => r.id === BASE_ID[c.kind])

    return base ? [{ c, row: caseRow(c, base, NOW) }] : []
  })
}

test('the omp panel draws each text part of an open question, task and finding at the title’s edge, and its answers and buttons one step in', () => {
  const levels = new Set(baseCases().flatMap(({ c, row }) => (c.typing ? [] : drawnLevels(c, row))))
  const parts = Object.keys(START_OF) as RowPart[]

  expect([...levels].sort()).toEqual(
    parts.map(p => `${p} ${isSteppedIn(p) ? 'one step in' : 'at the title’s edge'}`).sort(),
  )
})

test('the omp panel puts partRows blank rows between the parts of an open question, task and finding, wide and narrow', () => {
  const cases = baseCases()

  expect(cases.map(({ c, row }) => ({ name: caseName(c), blankRows: drawnBlankRows(c, row) }))).toEqual(
    cases.map(({ c, row }) => ({ name: caseName(c), blankRows: expectedBlankRows(c, row) })),
  )
})
