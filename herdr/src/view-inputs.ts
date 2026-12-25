import { closedAt } from '../../core/domain/ledger-close'
import { isHeldSend } from '../../core/view/pressed'
import { earliestOf, type Holds } from '../../core/view/timing'
import { notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { UiState } from '../../core/view/ui-controller-types'
import type { RowNote, Session } from '../../types'

/** Everything a view reads of the controller's state. A view is built from this and never from the state itself. */
export type ViewInputs = { holds: Holds; notes: Record<string, RowNote> }

export const viewInputsOf = (ui: UiState, now: number): ViewInputs => ({ holds: holdsOf(ui, now), notes: notesOf(ui) })

/** When a close or press was made, and whether its message is held, so Cancel can keep its row on a tab shown since. */
export type PlacingTime = { at: number; isHeld: boolean }

/** The times of `s` a view compares `shownSince` with. */
export const placingTimes = ({ ledger, lastActions }: Session): PlacingTime[] => [
  ...[...ledger.closed, ...ledger.closedFindings].map(c => ({ at: closedAt(c), isHeld: false })),
  ...Object.values(lastActions).map(last => ({ at: last.at, isHeld: isHeldSend(last) })),
]

/**
 * A key that is the same for two inputs only when a view reads them alike. It holds every input whole but two. Of
 * `shownSince`, a view reads only which of `times` came after it, and whether it is null while a message is held.
 * `listInput` keeps a row closed since then in place, so with no such time a view reads none of it.
 */
export function viewInputsKey({ holds, notes }: ViewInputs, times: readonly PlacingTime[]): string {
  const { shownSince, listInput, ...whole } = holds
  const placedSince = shownSince === null ? null : earliestOf(times.map(t => t.at).filter(at => at >= shownSince))
  const isCancelShown = shownSince !== null && times.some(t => t.isHeld)

  return JSON.stringify([whole, notes, isCancelShown, placedSince, placedSince === null ? null : listInput])
}
