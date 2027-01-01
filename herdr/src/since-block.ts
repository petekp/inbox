import type { Button, Mark } from './blocks'

/**
 * The note about the person's absence, on a card: its title, which opens and shuts it, and what changed for them, one
 * sentence to a line. `sentences` is empty and `later` is null while it is shut. `toggle` is null while the title says
 * it all.
 */
export type SinceBlock = {
  kind: 'since'
  id: string
  title: string
  isOpen: boolean
  toggle: Button | null
  sentences: { id: string; mark: Mark; text: string }[]
  later: string | null
}
