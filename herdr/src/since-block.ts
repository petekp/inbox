import type { NoteChoice } from '../../core/view/steps-note'
import type { Button, Mark } from './blocks'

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
  decided: NoteChoice[]
}
