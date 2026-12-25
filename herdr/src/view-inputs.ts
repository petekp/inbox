import { closedAt } from '../../core/domain/ledger-close'
import { earliestOf, isShownSince, isUnseenAt, type Holds } from '../../core/view/timing'
import { notesOf } from '../../core/view/ui-controller'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { UiState } from '../../core/view/ui-controller-types'
import type { RowNote, Session } from '../../types'

/** Everything a view reads of the controller's state. A view is built from this and never from the state itself. */
export type ViewInputs = { holds: Holds; notes: Record<string, RowNote> }

export const viewInputsOf = (ui: UiState, now: number): ViewInputs => ({ holds: holdsOf(ui, now), notes: notesOf(ui) })

/** When each close and press of `s` was made: the times a view compares `shownSince` with. */
export const placingTimes = ({ ledger, lastActions }: Session): number[] => [
  ...ledger.closed.map(closedAt),
  ...ledger.closedFindings.map(closedAt),
  ...Object.values(lastActions).map(last => last.at),
]

/**
 * A key that is the same for two inputs only when a view reads them alike. It holds every input whole but three. Of
 * `shownSince` and `timesAway`, a view reads only which of `times` the person saw pass. `listInput` keeps a row closed
 * at one of those in place, so with none a view reads none of it.
 */
export function viewInputsKey({ holds, notes }: ViewInputs, times: readonly number[]): string {
  const { shownSince, timesAway, listInput, ...whole } = holds
  const shown = times.filter(at => isShownSince(at, shownSince))
  const placedSince = earliestOf(shown.filter(at => !isUnseenAt(at, timesAway)))
  if (placedSince === null) return JSON.stringify([whole, notes])
  const unseen = shown.filter(at => at > placedSince && isUnseenAt(at, timesAway))

  return JSON.stringify([whole, notes, placedSince, unseen, listInput])
}
