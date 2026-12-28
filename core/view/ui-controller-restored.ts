import type { SessionView } from './session-view'
import { hasWords } from './timing'
import { tabWaits, withCursor } from './ui-controller-selection'
import { ROW_TAB_IDS, type UiCommand, type UiState, type UiStep, withCommands } from './ui-controller-types'

/**
 * Selects the row an Undo is bringing back, once a row tab lists it open again, unless a field is open on another row.
 * An Undo clicked guards the row, as a click that opens a row does. The words of a typed reply that Cancel took back
 * come back as the row's draft, in its open field unless another field is open. A choice on the Status that takes a
 * reply again gets its words and its field back too.
 */
export function selectRestored(ui: UiState, view: SessionView, now: number): UiStep {
  const restoring = ui.restoring
  if (restoring === null) return withCommands(ui)
  const tab = ROW_TAB_IDS.find(t => tabWaits(ui, view, t).some(r => r.id === restoring.id && r.isWaiting))
  const isChoiceBack = view.steps?.note?.decided.some(
    c => c.id === restoring.id && c.reply.key?.press.action === 'type-choice',
  )
  if (tab === undefined && !isChoiceBack) return withCommands(ui)
  const { id, reply } = restoring
  const draft = ui.drafts[id]
  const isKept = reply === undefined || (draft !== undefined && hasWords(draft))
  const drafts = isKept ? ui.drafts : { ...ui.drafts, [id]: { text: reply, since: now } }
  const cleared = { ...ui, drafts, restoring: null }
  if (ui.typing !== null && ui.typing !== id) return withCommands(cleared)
  const focus: UiCommand[] = reply === undefined ? [] : [{ kind: 'focus-field', id }]
  const typing = reply === undefined ? ui.typing : id
  if (tab === undefined) return withCommands({ ...cleared, typing }, ...focus)
  const index = tabWaits(ui, view, tab).findIndex(r => r.id === id)
  const guard = restoring.by === 'click' ? { by: 'click' as const, at: now } : null
  const moved = withCursor({ ...cleared, typing }, tab, { id, index, guard })

  return withCommands(
    moved,
    ...(ui.tab === tab ? [{ kind: 'reveal', tab, id, closedId: null } as UiCommand] : []),
    ...focus,
  )
}
