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

type Unsent = ScopedView['unsent'][number]

/** The sessions that hold a message, each with its own line, and the line that counts those past `UNSENT_LINES_MAX`. */
export type UnsentLines = { named: { sessionKey: SessionKey; text: string }[]; rest: string | null }

const UNSENT_LINES_MAX = 3

const unsentIn = ({ name, words }: Unsent): string => `Not sent until you write in ${name}: ${words}`

/** What waits for the person's next message, for a page whose lines each open the session they name. */
export function unsentLines({ unsent }: Pick<ScopedView, 'unsent'>, ownKey?: SessionKey): UnsentLines {
  const all = unsent.filter(s => s.sessionKey !== ownKey)
  const more = all.length - UNSENT_LINES_MAX

  return {
    named: all.slice(0, UNSENT_LINES_MAX).map(s => ({ sessionKey: s.sessionKey, text: unsentIn(s) })),
    rest: more > 0 ? `Not sent until you write in ${more} more ${more === 1 ? 'session' : 'sessions'}` : null,
  }
}

/** The gaps of the sessions in `view`. A coordinator's page says its own, so `ownKey` leaves that session out. */
export function sessionGaps(view: Pick<ScopedView, 'unsent' | 'mayMissRows'>, ownKey?: SessionKey): SessionGaps {
  const [first, ...others] = view.unsent.filter(s => s.sessionKey !== ownKey)
  const unsent = !first
    ? null
    : others.length > 0
      ? `Not sent until you write in ${others.length + 1} sessions`
      : unsentIn(first)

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
