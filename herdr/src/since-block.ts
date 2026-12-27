import type { Button } from './blocks'

/**
 * The note about the person's absence, on a card: its title, which opens and shuts it, and what changed under a quiet
 * label. `parts` is empty while it is shut.
 */
export type SinceBlock = {
  kind: 'since'
  id: string
  title: string
  isOpen: boolean
  toggle: Button
  parts: { label: string; text: string }[]
}
