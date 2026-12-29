import { feedbackTone, rowFeedbackText } from '../../core/view/feedback'
import { actionLabel, closedMarkTone, rowMark, rowTitle, settledLabel } from '../../core/view/rows'
import type { ResultMark, RowView, SettledState } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { button } from './blocks'
import type { Button, Mark, RowBlock } from './blocks'

export const markOf = (m: ResultMark | null): Mark | null =>
  m ? { text: m.text, tone: m.tone ?? 'muted', isRunning: m.isRunning } : null

/** Where a settled row is drawn: its block's id, its Undo button's, and the age the row showed while open. */
type SettledPlace = { id: string; undoId: string; age: string | null }

/**
 * A settled row's Undo, as the plan's `undo` action gives it while Undo lasts. Once Undo ends, the button is spent: it
 * fades out, and its place stays empty until the row folds.
 */
function undoButtons(row: RowView, state: SettledState, undoId: string): Button[] {
  const runsOutAt = state.at + SETTLED_MS
  const undo = row.actions.find(a => a.press.action === 'undo')
  if (undo) {
    const { press, kind, emphasis, isOut } = undo
    return [
      { ...button(undoId, actionLabel(undo), emphasis, { is: 'press', press, effects: [], kind }), isOut, runsOutAt },
    ]
  }
  if (!state.offersUndo) return []

  return [{ ...button(undoId, state.undoLabel, 'normal'), isSpent: true, runsOutAt }]
}

/**
 * A settled row, as every page of the look draws it: its title, what the press did, and its Undo. It takes no cursor.
 */
export function settledRowBlock(row: RowView, state: SettledState, place: SettledPlace): RowBlock {
  const { feedback } = row
  const text = rowFeedbackText(row, 'herdr')
  const note = state.note === undefined ? null : { text: state.note, tone: 'muted' as const, source: null }
  const markTone = closedMarkTone(state)

  return {
    kind: 'row',
    id: place.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, 'herdr'),
    age: place.age,
    isAgeHidden: true,
    feedback: text && feedback ? { text, tone: feedbackTone(feedback), source: feedback } : note,
    settled: {
      label: settledLabel(state),
      markTint: markTone === 'muted' ? null : markTone,
      at: state.at,
    },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: undoButtons(row, state, place.undoId),
    field: null,
  }
}
