import type { NotePart } from '../../core/view/steps-note'
import type { Button } from './blocks'

/**
 * The note about the person's absence, on a card: its title, which opens and shuts it, and its text under quiet
 * labels. `parts` is empty while it is shut.
 */
export type SinceBlock = {
  kind: 'since'
  id: string
  title: string
  isOpen: boolean
  toggle: Button
  parts: NotePart[]
}
