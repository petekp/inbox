import type { Absence, Session } from '../../types'
import { absenceOf, lastHereOf, noteEndsAt } from '../domain/presence'
import { isListInUseSince, isSeenAt } from './timing'
import type { Holds } from './timing'

/** The absence the page's note tells of. `endsAt` is as in `StepsNote`. */
export type ShownAbsence = Absence & { endsAt: number | null }

/** What of a look can keep a note that has ended in place. */
export type NoteHolds = Pick<Holds, 'shownSince' | 'timesAway' | 'listInput'>

/**
 * The absence the note tells of, until the note ends. A look that shows the page then keeps it while the person's
 * pointer is on the note, or while they have been using the page since before it ended, so nothing moves under a click.
 * It keeps an unread note that ends an hour after they came back while they read it: for a look that began since they
 * last did something.
 */
export function shownAbsence(
  s: Pick<Session, 'presence' | 'lastActions'>,
  now: number,
  { shownSince, timesAway, listInput }: NoteHolds,
): ShownAbsence | null {
  const back = s.presence.back ?? null
  const endsAt = back && noteEndsAt(s, back)
  const absence = absenceOf(s, now)
  if (absence !== null) return { ...absence, endsAt: absence.endedAt === undefined ? null : endsAt }
  if (back === null || endsAt === null || !isSeenAt(endsAt, { shownSince, timesAway })) return null
  const isPointerOnNote = listInput?.isOnNote === true && listInput.since <= endsAt
  const isBeingRead = back.read === null && shownSince !== null && shownSince > (lastHereOf(s)?.at ?? -Infinity)
  const isHeld = isPointerOnNote || isBeingRead || isListInUseSince(listInput, endsAt, now)

  return isHeld ? { ...back, endsAt } : null
}
