import { expect, test } from 'bun:test'
import { rowKeyPlan } from '../../core/view/action-plan'
import { isSteppedIn, partPairs, partRows, rowParts } from '../../core/view/row-parts'
import type { AnswersForm, Connector, RowPart } from '../../core/view/row-parts'
import { rowTitle } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import { baseIdOf, caseName, caseRow, rowCases } from '../../tests/row-part-cases'
import type { RowCase } from '../../tests/row-part-cases'
import { drawLine } from '../src/panel-draw'
import { entriesOf } from '../src/panel-entries'
import { INITIAL_UI } from '../src/panel'
import { pageStep } from '../src/panel-page'
import { linesOf } from '../src/panel-lines'
import { NOW, screenOf, strip, style, withCursorOn } from './panel-harness'

const WIDE = 200
const NARROW = 40

function answersOf(row: RowView, isWide: boolean): AnswersForm | null {
  const { options, answerRow, connector } = rowKeyPlan(row, true)
  if (connector === null) return null
  if (connector === 'results') return { is: 'side by side', hasReason: false }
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
  detail: row => row.detail,
  file: row => row.fileName,
  answer: row => rowKeyPlan(row, true).options[0]?.action.label,
  answers: row => rowKeyPlan(row, true).results.flatMap(k => (k.slot === 'choice' ? [k.action.label] : []))[0],
  buttons: row => rowKeyPlan(row, true).more[0]?.action.label,
}

const AFTER_ARM = /[^\s│├└─]/
const BUTTON_PAD = 1

const levelOf = (connector: Connector, part: string, isStepped: boolean) =>
  `${part} of ${connector ?? 'no connector'} ${isStepped ? 'one step in' : 'at the title’s edge'}`

function drawnLevels(c: RowCase, row: RowView): string[] {
  const { connector } = rowKeyPlan(row, true)
  const [first = '', ...lines] = drawnCase(c, row).map(strip)
  const title = rowTitle(row, 'omp')
  const titleAt = first.indexOf(title.split(' ')[0] ?? title)

  return Object.entries(START_OF).flatMap(([part, startOf]) => {
    const start = startOf(row)?.split(' ')[0]
    const line = start ? lines.find(l => l.includes(start)) : undefined
    const isStepped = line !== undefined && line.search(AFTER_ARM) > titleAt + BUTTON_PAD

    return line === undefined ? [] : [levelOf(connector, part, isStepped)]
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
    const base = bases.find(r => r.id === baseIdOf(c))

    return base ? [{ c, row: caseRow(c, base, NOW) }] : []
  })
}

test('the omp panel draws each text part of an open question, task and finding at the title’s edge, and its answers and buttons one step in only when a connector leads to them', () => {
  const levels = new Set(baseCases().flatMap(({ c, row }) => (c.typing ? [] : drawnLevels(c, row))))
  const drawnParts: [Connector, RowPart[]][] = [
    ['answers', ['holdsUp', 'context', 'answer', 'buttons']],
    ['results', ['holdsUp', 'context', 'answers', 'buttons']],
    [null, ['holdsUp', 'context', 'detail', 'file', 'buttons']],
  ]

  expect([...levels].sort()).toEqual(
    drawnParts.flatMap(([connector, parts]) => parts.map(p => levelOf(connector, p, isSteppedIn(p, connector)))).sort(),
  )
})

test('the omp panel puts partRows blank rows between the parts of an open question, task and finding, wide and narrow', () => {
  const cases = baseCases()

  expect(cases.map(({ c, row }) => ({ name: caseName(c), blankRows: drawnBlankRows(c, row) }))).toEqual(
    cases.map(({ c, row }) => ({ name: caseName(c), blankRows: expectedBlankRows(c, row) })),
  )
})
