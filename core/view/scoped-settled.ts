import type { Precondition } from '../domain/preconditions'
import type { SummaryAsk, SummaryFinding } from '../domain/session-tree'
import { drawnPreconditions } from './press-preconditions'
import { allRows, type RowView, type SettledState } from './rows'
import type { SessionView } from './session-view'

/** A row a press settled, as the page of its session draws it, and what its Undo is sent with. */
export type SettledRow = { row: RowView; state: SettledState; undoWhen: readonly Precondition[] }

/** The rows of `view` that a press settled and that still keep their place. One its agent closed itself has no Undo. */
export const settledRowsOf = (view: SessionView): SettledRow[] =>
  allRows(view).flatMap(row => {
    const { state } = row
    if (state.is !== 'settled' || !state.offersUndo) return []
    return [{ row, state, undoWhen: drawnPreconditions(view, { action: 'undo', id: row.id }) }]
  })

/** A settled question, task or pull request's row as an ask, for the places a page sorts and names its rows by. */
export const settledAsk = ({ id, type, title, at }: RowView): SummaryAsk => ({
  id,
  kind: type === 'task' || type === 'pr' ? type : 'question',
  title,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at: at ?? 0,
  holdsUp: [],
  actions: [],
})

/** A settled finding as a summary lists one. */
export const settledFinding = ({ id, title, at, detail, finding }: RowView): SummaryFinding => ({
  id,
  kind: finding?.kind ?? 'issue',
  title,
  detail,
  path: finding?.path ?? null,
  at: at ?? 0,
})
