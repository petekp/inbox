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
 * The note about the person's absence, on a card: its title, which opens and shuts it, what changed for them, one
 * sentence to a line, and what the agent decided alone. The lists are empty and `later` is null while it is shut.
 * `toggle` is null while the title says it all.
 */
export type SinceBlock = {
  kind: 'since'
  id: string
  title: string
  /** Whether its title and text start at the text column, as they do under a met goal, rather than at the edge. */
  isAtText: boolean
  isOpen: boolean
  toggle: Button | null
  sentences: { id: string; mark: Mark; text: string }[]
  later: string | null
  decidedTitle: string | null
  decided: SinceChoice[]
}
