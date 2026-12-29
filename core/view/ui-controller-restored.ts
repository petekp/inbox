import type { RowWait } from './action-plan'
import { allRows } from './rows'
import type { SessionView } from './session-view'
import { holdsPart, withPart } from './draft-parts'
import type { SentPart } from './draft-parts'
import { pointsPageAt } from './points-open'
import { writingOn } from './timing'
import { tabWaits, withCursor } from './ui-controller-selection'
import { ROW_TAB_IDS, type UiCommand, type UiState, type UiStep, withCommands } from './ui-controller-types'

/** Whether row `id` waits on the agent for a message other than the press made at `heldAt`, as once Cancel took it back. */
const isWithAgentAgain = (view: SessionView, id: string, heldAt: number | undefined): boolean =>
  allRows(view).some(r => r.id === id && r.state.is === 'handedOff') && view.lastActions[id]?.at !== heldAt

/**
 * Selects the row an Undo is bringing back, once a row tab lists it open again, unless a field is open on another row.
 * An Undo clicked guards the row, as a click that opens a row does. The words of a typed reply that Cancel took back
 * come back as the row's draft, in its open field unless another field is open. So do its answers to a question's points,
 * on their page. A choice on the Status that takes a reply again gets its words and its field back too.
 */
export function selectRestored(ui: UiState, view: SessionView, now: number): UiStep {
  const restoring = ui.restoring
  if (restoring === null) return withCommands(ui)
  const isBack = ({ id, isWaiting }: RowWait) =>
    id === restoring.id &&
    (isWaiting || (restoring.points !== undefined && isWithAgentAgain(view, id, restoring.heldAt)))
  const tab = ROW_TAB_IDS.find(t => tabWaits(ui, view, t).some(isBack))
  const isChoiceBack = view.steps?.note?.decided.some(
    c => c.id === restoring.id && c.reply.key?.press.action === 'type-choice',
  )
  if (tab === undefined && !isChoiceBack) return withCommands(ui)
  const { id, reply, points } = restoring
  const back: SentPart | null = points ? { text: '', points } : reply === undefined ? null : { text: reply }
  const isKept = back === null || (!back.points && holdsPart(ui.drafts[id], back))
  const drafts = isKept ? ui.drafts : { ...ui.drafts, [id]: withPart(ui.drafts[id], back, now) }
  const cleared = {
    ...ui,
    drafts,
    restoring: null,
    ...(points ? { pointsPage: pointsPageAt({ drafts }, view, id) } : {}),
  }
  const writing = writingOn(ui)
  if (writing !== null && writing !== id) return withCommands({ ...cleared, pointsPage: ui.pointsPage })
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
