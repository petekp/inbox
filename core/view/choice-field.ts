import { isChoiceId } from '../domain/choices'
import type { SessionView } from './session-view'
import { isNoteOpen } from './steps-note'
import type { UiState } from './ui-controller-types'

/**
 * `ui` with the field on a choice closed once the page draws the choice no more, as when the person folds its note, so
 * no key types into a field they cannot see. The draft stays, and Change this opens the field with it.
 */
export function withChoiceFieldDrawn(ui: UiState, view: SessionView): UiState {
  if (ui.typing === null || !isChoiceId(ui.typing)) return ui
  const { note } = view.steps
  const isOpen = note !== null && isNoteOpen(note, id => ui.statusUnfolded.includes(id))
  const isDrawn = isOpen && note.decided.some(c => c.id === ui.typing)

  return isDrawn ? ui : { ...ui, typing: null }
}
