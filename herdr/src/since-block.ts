import type { Button, Mark } from './blocks'

/**
 * The note about the person's absence, on a card: its title, which opens and shuts it, and what changed, one change
 * on each line. `changes` is empty while it is shut.
 */
export type SinceBlock = {
  kind: 'since'
  id: string
  title: string
  isOpen: boolean
  toggle: Button
  changes: { id: string; mark: Mark; name: string; word: string | null }[]
}
