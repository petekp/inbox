import type { SessionKey } from '../../core/domain/session-tree'
import type { TreeStroke } from './blocks'

/** The header of a session on All: its name and what it does now. The whole header opens the session's page. */
export type CardBlock = {
  kind: 'card'
  id: string
  opens: SessionKey
  depth: number
  tree: TreeStroke[]
  name: string
  /** The session's machine, when it is not this one, and the parent it lost, or null. */
  origin: string | null
  sentence: string | null
  /** Why the card may miss something, as "reading", or null. */
  note: string | null
  isSelected: boolean
  /** Whether it is inside another coordinator's card, where its name is smaller. */
  isInside: boolean
  /** Whether it is inside another one's card with nothing for the person, so it takes one line. */
  isOneLine: boolean
}

/** The line that ends a card's rows, as "2 more for you", which opens the session's page, where the rest are. */
export type CardMoreBlock = {
  kind: 'cardMore'
  id: string
  opens: SessionKey
  /** The card's header, which the person comes back to. */
  header: string
  depth: number
  tree: TreeStroke[]
  text: string
}

/** The bottom edge of a card's frame, under all it holds. */
export type CardEndBlock = { kind: 'cardEnd'; id: string }
