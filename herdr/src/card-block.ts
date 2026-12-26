import type { SessionKey } from '../../core/domain/session-tree'
import type { Button, TreeStroke } from './blocks'

/**
 * A session's name on All, which opens the session's page. It stands above the session's card, or inside another
 * coordinator's card, where one with nothing for the person says on the same line what it does now.
 */
export type CardBlock = {
  kind: 'card'
  id: string
  opens: SessionKey
  depth: number
  tree: TreeStroke[]
  name: string
  /** The session's machine, when it is not this one, and the parent it lost, or null. */
  origin: string | null
  /** What a session on one line does now, or null when an underway row says it. */
  sentence: string | null
  /** Why the card may miss something, as "reading", or null. */
  note: string | null
  isSelected: boolean
  /** Whether it is inside another coordinator's card, where its name is smaller. */
  isInside: boolean
  /** Whether it is inside another one's card with nothing for the person, so it takes one line. */
  isOneLine: boolean
}

/** What a session does now, as the first row under its name. */
export type UnderwayBlock = {
  kind: 'underway'
  id: string
  depth: number
  tree: TreeStroke[]
  isWorking: boolean
  text: string
  /** The press of the whole row, which goes to the session's terminal. Null with none known, or when the look follows it. */
  goThere: Button | null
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

/** Whether `b` is a session's name above its card. */
export const isCardName = (b: { kind: string } | CardBlock): boolean =>
  b.kind === 'card' && 'isInside' in b && !b.isInside
