import { answersFitLine } from '../../core/view/action-plan'
import { earlierLineText } from '../../core/domain/earlier-answers'
import type { RowPart } from '../../core/view/row-parts'
import type { Button, Line } from './panel-lines'
import { visibleLength, wrapText } from './panel-text'
import type { PartAt } from './panel-row-parts'
import type { Style } from './panel'

/**
 * An open ask's Holds up line, context, earlier answer and answers' lines, in that order, each from `partAt`. The
 * answers sit on a trunk that starts at the title's edge, under the text over them, and ends at the last one. Answers
 * the line's `answerRow` lets sit side by side, and that fit the room, share one arm, with the recommendation's reason
 * under them.
 */
export function askTreeLines(
  line: Line,
  partAt: PartAt,
  width: number,
  s: Style,
  /** An answer's button as the lines of its cell, given its index among the line's buttons and the room it has. */
  cell: (b: Button, index: number, room: number) => string[],
  /** Cells an answer's label starts in from its button's edge, where the answer's note starts. */
  labelCells: (b: Button) => number,
): string[] {
  const row = line.row
  if (!row || row.state.is === 'settled') return []
  const titleAt = partAt('title')
  const step = partAt('answer') - titleAt
  const margin = ' '.repeat(titleAt)
  const room = Math.max(10, width - partAt('answer') - 1)
  const trunk = '│'.padEnd(step)
  const tee = '├─'.padEnd(step)
  const last = '└─'.padEnd(step)
  const none = ' '.repeat(step)
  const answers = line.buttons.flatMap((b, index) => (b.option ? [{ b, index, note: b.option.note }] : []))
  const marginOf = (part: RowPart) => ' '.repeat(partAt(part))
  const wrapped = (part: RowPart, t: string) => wrapText(t, Math.max(10, width - partAt(part) - 1))
  const text = (part: RowPart, t: string): string[] => wrapped(part, t).map(l => marginOf(part) + s.dim(l))
  const note = (t: string, gutter: string, indent: number): string[] =>
    wrapText(t, room - indent).map(l => s.dim(margin + gutter + ' '.repeat(indent) + l))
  const out: string[] = [
    ...(row.holdsUpLine ? text('holdsUp', row.holdsUpLine) : []),
    ...(row.contextLine ? text('context', row.contextLine) : []),
  ]
  const earlier = row.earlierLine
  if (earlier) {
    const head = earlier.lead + earlier.answer
    wrapped('earlier', earlierLineText(earlier)).forEach((l, i) => {
      const isAnswerWhole = i === 0 && l.startsWith(head)
      out.push(
        isAnswerWhole
          ? marginOf('earlier') + s.dim(earlier.lead) + s.bold(earlier.answer) + s.dim(l.slice(head.length))
          : marginOf('earlier') + s.dim(l),
      )
    })
  }
  const answerRow = line.answerRow ?? null
  const oneLine = answers.map(a => cell(a.b, a.index, Infinity)[0] ?? '')
  const first = answers[0]
  if (answerRow && first && answersFitLine(oneLine.map(visibleLength), 0, room)) {
    out.push(s.dim(margin + last) + oneLine.join(''))
    if (answerRow.recLine) out.push(...note(answerRow.recLine, none, labelCells(first.b)))

    return out
  }
  answers.forEach((a, n) => {
    const isLast = n === answers.length - 1
    const gutter = isLast ? none : trunk
    const [top = '', ...more] = cell(a.b, a.index, room)
    out.push(s.dim(margin + (isLast ? last : tee)) + top, ...more.map(l => s.dim(margin + gutter) + l))
    if (a.note) out.push(...note(a.note, gutter, labelCells(a.b)))
  })

  return out
}
