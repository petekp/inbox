import type { NoteChoice } from '../../core/view/steps-note'
import type { Button, Field, Mark } from './blocks'
import type { PressLine } from './press-line'

/** A choice the agent made alone: Change this, or the field it opened in its place, over the line on the person's reply. */
export type SinceChoice = Pick<NoteChoice, 'id' | 'text' | 'why'> & {
  buttons: Button[]
  field: Field | null
  feedback: PressLine | null
}

/**
 * The note about the person's absence, on a card: its title, which opens and shuts it, what changed, one change on
 * each line, and what the agent decided alone. `changes` and `decided` are empty while it is shut.
 */
export type SinceBlock = {
  kind: 'since'
  id: string
  title: string
  isOpen: boolean
  toggle: Button
  changes: { id: string; mark: Mark; name: string; word: string | null }[]
  decidedTitle: string | null
  decided: SinceChoice[]
}
