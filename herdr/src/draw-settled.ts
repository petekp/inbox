import { undoPlaceEndsAt } from '../../core/view/ui-controller-clock'
import { feedbackTone, rowFeedbackText } from '../../core/view/feedback'
import { actionLabel, closedTitleTone, rowMark, rowTitle, settledLabel } from '../../core/view/rows'
import type { ResultMark, RowView, SettledState } from '../../core/view/rows'
import { SETTLED_MS } from '../../core/view/timing'
import { button } from './blocks'
import type { Button, Mark, RowBlock } from './blocks'

export const markOf = (m: ResultMark | null): Mark | null =>
  m ? { text: m.text, tone: m.tone ?? 'muted', isRunning: m.isRunning } : null

/** Where a settled row is drawn: its block's id, its Undo button's, and whether the clock of the draw has reached a time. */
type SettledPlace = { id: string; undoId: string; isReached: (at: number) => boolean }

/**
 * A settled row's Undo, as the plan's `undo` action gives it while Undo lasts. The panel draws it at the end of the
 * result line. Once Undo ends, the button keeps its place and its label, muted and taking no press, until the row
 * folds. A row whose message waits for the agent stays until the agent takes it, so from `undoPlaceEndsAt` its spent
 * Undo leaves: `SpentLeaves` fades it out.
 */
function undoButtons(row: RowView, state: SettledState, { undoId, isReached }: SettledPlace): Button[] {
  const runsOutAt = state.at + SETTLED_MS
  const undo = row.actions.find(a => a.press.action === 'undo')
  if (undo) {
    const { press, kind, emphasis, isOut } = undo
    return [
      { ...button(undoId, actionLabel(undo), emphasis, { is: 'press', press, effects: [], kind }), isOut, runsOutAt },
    ]
  }
  if (!state.offersUndo) return []
  const leftAt = state.delivery === 'queued' ? undoPlaceEndsAt(state) : null
  const leaving = leftAt !== null && isReached(leftAt) ? { leftAt } : {}

  return [{ ...button(undoId, state.undoLabel, 'normal'), isSpent: true, ...leaving, runsOutAt }]
}

/** A settled row, as every page of the look draws it: its title, what the press did, and its Undo. It takes no cursor. */
export function settledRowBlock(row: RowView, state: SettledState, place: SettledPlace): RowBlock {
  const { feedback } = row
  const text = rowFeedbackText(row, 'herdr')
  const tone = closedTitleTone(state)

  return {
    kind: 'row',
    id: place.id,
    depth: 0,
    mark: markOf(rowMark(row)),
    title: rowTitle(row, 'herdr'),
    age: null,
    feedback: text && feedback ? { text, tone: feedbackTone(feedback), source: feedback } : null,
    settled: {
      label: settledLabel(state.label, state.delivery, state.reply),
      tint: tone === 'muted' ? null : tone,
      at: state.at,
    },
    isDim: true,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: undoButtons(row, state, place),
    field: null,
  }
}
