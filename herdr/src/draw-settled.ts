import { feedbackTone, rowFeedbackText } from '../../core/view/feedback'
import { answerName, saysQuestion } from '../../core/view/answer-names'
import { responseWords } from '../../core/view/response'
import {
  ROW_COPY,
  actionLabel,
  closedMarkTone,
  outcomeLabel,
  rowMark,
  rowTitle,
  settledLabel,
} from '../../core/view/rows'
import type { ResultMark, RowView, SettledState } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { button } from './blocks'
import type { Button, Mark, RowBlock } from './blocks'

export const markOf = (m: ResultMark | null): Mark | null =>
  m ? { text: m.text, tone: m.tone ?? 'muted', isRunning: m.isRunning } : null

/** Where a settled row is drawn: its block's id, its Undo button's, and the age the row showed while open. */
type SettledPlace = { id: string; undoId: string; age: string | null }

/**
 * A settled row's Undo or Cancel, as the plan's `undo` action gives it while it works.
 */
function undoButtons(row: RowView, state: SettledState, undoId: string): Button[] {
  const runsOutAt = state.delivery === 'waiting' ? Infinity : state.at + SETTLED_MS
  const undo = row.actions.find(a => a.press.action === 'undo')
  if (undo === undefined) return []
  const { press, kind, emphasis, isOut } = undo

  return [
    { ...button(undoId, actionLabel(undo), emphasis, { is: 'press', press, effects: [], kind }), isOut, runsOutAt },
  ]
}

/** Whether an answer, picked or typed, or the person's own close settled the row, and not a hand-off such as Fix. */
const isAnswered = ({ isResponse, reply, offersUndo, undoLabel }: SettledState): boolean =>
  isResponse === true || reply !== undefined || (offersUndo && undoLabel === ROW_COPY.undo)

/** What the line of an answered row reads: what the person chose, by its name, then what the row asked. */
function answerLine(row: RowView, state: SettledState): { label: string; asked: string | null } {
  const options = row.item?.options ?? []
  const picked = options.find(o => outcomeLabel({ outcome: o }) === state.label)
  const name = picked === undefined ? state.label : answerName(options, picked)
  const line = settledLabel({ ...state, label: name })
  const title = rowTitle(row, 'herdr')

  return { label: responseWords(line) ?? line, asked: saysQuestion(state.reply ?? name, title) ? null : title }
}

/**
 * A settled row, as every page of the look draws it, with its Undo: an answered row on one line (`answerLine`), and any
 * other as its title and what the press did. It takes no cursor.
 */
export function settledRowBlock(row: RowView, state: SettledState, place: SettledPlace): RowBlock {
  const { feedback } = row
  const text = rowFeedbackText(row, 'herdr')
  const markTone = closedMarkTone(state)

  return {
    kind: 'row',
    id: place.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, 'herdr'),
    age: place.age,
    isAgeHidden: true,
    feedback: text && feedback ? { text, tone: feedbackTone(feedback), source: feedback } : null,
    settled: {
      ...(isAnswered(state) ? answerLine(row, state) : { label: settledLabel(state) }),
      markTint: markTone === 'muted' ? null : markTone,
      at: state.at,
      keepsUndoSpace: state.keepsUndoSpace === true,
    },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: undoButtons(row, state, place.undoId),
    field: null,
  }
}
