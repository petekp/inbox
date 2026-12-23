import type { SessionKey } from '../../core/domain/session-tree'
import type { Button, TreeStroke } from './blocks'

/** A coordinator's header on All. Its page opens from its button, and the rest of it folds the rows under it. */
export type CardBlock = {
  kind: 'card'
  id: string
  opens: SessionKey
  depth: number
  tree: TreeStroke[]
  name: string
  /** The coordinator's machine, when it is not this one, and the parent it lost, or null. */
  origin: string | null
  sentence: string | null
  /** Why the card may miss something, as "reading", or null. */
  note: string | null
  counts: { questions: number; tasks: number }
  /** Nothing in the card waits, so its header is an outline with no fill. */
  isClear: boolean
  isOpen: boolean
  /** The press that folds or opens the card, or null for a card with no rows. */
  toggle: Button | null
}

const CARD_ID = 'card '

export const cardIdOf = (key: SessionKey): string => `${CARD_ID}${key}`

/** The coordinator whose card block `id` is, or null for another block. */
export const cardKeyOf = (id: string): SessionKey | null => (id.startsWith(CARD_ID) ? id.slice(CARD_ID.length) : null)
