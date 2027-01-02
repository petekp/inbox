import { nextInRun } from './open-row'
import { allRows, type RowView } from './rows'
import type { SessionView } from './session-view'
import { isRowTab } from './tabs'
import { collapseRow, selectRow, tabWaits } from './ui-controller-selection'
import { withCommands, type InputKind, type UiState, type UiStep } from './ui-controller-types'

/** Whether no session saves a fold of `row`, whose news `core/view/collapse.ts` does not list. */
const isFoldUnsaved = ({ type }: RowView): boolean => type === 'dialog' || type === 'pr'

const wordsOf = ({ title, noteLine }: RowView): string => JSON.stringify([title, noteLine])

/** The look with the rows put off that only it knows about, less those that left or now ask something else, and their folds. */
export function withPutOffSettled(ui: UiState, view: SessionView): UiState {
  const { putOff } = ui
  if (putOff === undefined) return ui
  const words = new Map(allRows(view).map(r => [r.id, wordsOf(r)]))
  const isKept = (id: string) => putOff[id] === undefined || words.get(id) === putOff[id]
  if (Object.keys(putOff).every(isKept)) return ui
  const keptOf = <V>(byId: Readonly<Record<string, V>>) =>
    Object.fromEntries(Object.entries(byId).filter(([id]) => isKept(id)))

  return { ...ui, putOff: keptOf(putOff), collapses: keptOf(ui.collapses) }
}

/**
 * Folds row `id` for later and opens the next one that waits, from the top once none waits under it. With none, no row
 * is open. The row keeps its place and its count, and opens by itself only when something new arrives on it.
 */
export function putOffRow(ui: UiState, view: SessionView, id: string, by: InputKind, now: number): UiStep {
  const { tab } = ui
  if (!isRowTab(tab)) return withCommands(ui)
  const folded = collapseRow(ui, view, id, true, now)
  const row = allRows(view).find(r => r.id === id)
  const noted = row && isFoldUnsaved(row) ? { ...folded.ui, putOff: { ...ui.putOff, [id]: wordsOf(row) } } : folded.ui
  const waits = tabWaits(noted, view, tab)
  const nextId = nextInRun(waits, waits.findIndex(r => r.id === id) + 1)
  const opened = selectRow(noted, view, tab, nextId, by, now)
  const reveal = nextId === null ? [] : [{ kind: 'reveal' as const, tab, id: nextId, closedId: id }]

  return withCommands(opened, ...folded.commands, ...reveal)
}
