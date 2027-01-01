import type { SessionKey } from '../domain/session-tree'
import { nothingText } from './band'
import type { ScopedView } from './scoped-view'

/** The ledger state of a page that shows several sessions whose rows may be missing some. */
export const MISSING_ROWS = { is: 'unavailable', why: 'read-failed' } as const

/** What keeps a page of several sessions from saying that nothing waits, beside its rows and the sessions not read yet. */
export type SessionGaps = {
  /** What waits for the person's next message, and where, as "Not sent until you write in harbor: Fix". */
  unsent: string | null
  mayMissRows: boolean
}

/** The gaps of the sessions in `view`. A coordinator's page says its own, so `ownKey` leaves that session out. */
export function sessionGaps(view: Pick<ScopedView, 'unsent' | 'mayMissRows'>, ownKey?: SessionKey): SessionGaps {
  const [first, ...others] = view.unsent.filter(s => s.sessionKey !== ownKey)
  const unsent = !first
    ? null
    : others.length > 0
      ? `Not sent until you write in ${others.length + 1} sessions`
      : `Not sent until you write in ${first.name}: ${first.words}`

  return { unsent, mayMissRows: view.mayMissRows }
}

/**
 * What a page of several sessions says while it lists no ask: what waits for the person's next message, else that it may
 * be out of date, else `clear`. Null while the page lists an ask, and while only a session it could not read or has not
 * read yet keeps it from saying `clear`.
 */
export function scopedNothingText(view: ScopedView, clear: string): string | null {
  if (view.asks.length > 0) return null
  const { unsent, mayMissRows } = sessionGaps(view)
  if (unsent !== null) return unsent
  if (view.degradedSources.length > 0 || view.unreadSessions > 0) return null

  return mayMissRows ? nothingText(MISSING_ROWS).text : clear
}
