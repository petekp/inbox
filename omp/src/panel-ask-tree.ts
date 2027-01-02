import { answersFitLine } from '../../core/view/action-plan'
import { pointBlocks, pointGapRows } from '../../core/view/point-lines'
import type { RowPart } from '../../core/view/row-parts'
import type { Button, Line } from './panel-lines'
import { visibleLength, wrapText } from './panel-text'
import type { PartAt } from './panel-row-parts'
import type { Style } from './panel'

/** An open ask's Holds up line, context and points, in that order, each from `partAt`. */
export function askTextLines({ row }: Line, partAt: PartAt, width: number, s: Style): string[] {
  if (!row || row.state.is === 'settled') return []
  const text = (part: RowPart, t: string | null): string[] => {
    if (t === null) return []
    const room = Math.max(10, width - partAt(part) - 1)

    return wrapText(t, room).map(l => ' '.repeat(partAt(part)) + s.dim(l))
  }

  const blocks = pointBlocks(row).map(block => text('detail', block))
  const gapRows = pointGapRows(blocks.map(lines => lines.length))
  const blank = (rows = 0) => Array<string>(rows).fill('')
  // omp draws no blank row above the buttons, which would read as the last point's.
  const points = [...blocks.flatMap((lines, n) => [...blank(gapRows[n]), ...lines]), ...blank(gapRows[0])]

  return [...text('holdsUp', row.noteLine), ...text('context', row.contextLine), ...points]
}

/** The lines one branch of a row's connector leads to, as they draw from the end of its arm. */
export type Branch = string[]

/**
 * A question's answers, a branch to each with its note under it, in `room` cells. Answers the line's `answerRow` lets
 * sit side by side, and that fit the room, share one branch, with the recommendation's reason under them.
 */
export function answerBranches(
  line: Line,
  room: number,
  s: Style,
  /** An answer's button as the lines of its cell, given its index among the line's buttons and the room it has. */
  cell: (b: Button, index: number, room: number) => string[],
  /** Cells an answer's label starts in from its button's edge, where the answer's note starts. */
  labelCells: (b: Button) => number,
): Branch[] {
  const answers = line.buttons.flatMap((b, index) => (b.option ? [{ b, index, note: b.option.note }] : []))
  const note = (t: string, indent: number): string[] =>
    wrapText(t, room - indent).map(l => s.dim(' '.repeat(indent) + l))
  const { answerRow } = line
  const oneLine = answers.map(a => cell(a.b, a.index, Infinity)[0] ?? '')
  const first = answers[0]
  if (answerRow && first && answersFitLine(oneLine.map(visibleLength), 0, room))
    return [[oneLine.join(''), ...(answerRow.recLine ? note(answerRow.recLine, labelCells(first.b)) : [])]]

  return answers.map(a => [...cell(a.b, a.index, room), ...(a.note ? note(a.note, labelCells(a.b)) : [])])
}

/**
 * `branches` on an open row's connector, whose trunk starts at the title's edge, under the text over them. An arm leads
 * to each branch's first line, and the trunk ends at the last one.
 */
export function connectorLines(branches: Branch[], partAt: PartAt, s: Style): string[] {
  const margin = ' '.repeat(partAt('title'))
  const step = partAt('buttons') - partAt('title')

  return branches.flatMap((branch, n) => {
    const isLast = n === branches.length - 1
    const arm = s.dim(margin + (isLast ? '└─' : '├─').padEnd(step))
    const beside = isLast ? margin + ' '.repeat(step) : s.dim(margin + '│'.padEnd(step))

    return branch.map((l, at) => (at === 0 ? arm : beside) + l)
  })
}
