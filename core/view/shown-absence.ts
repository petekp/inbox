import type { Absence, Session } from '../../types'
import { readAtMove } from '../domain/note-read'
import { absenceOf, lastHereOf, movedOnAt, noteEndsAt } from '../domain/presence'
import { isListInUseSince, isSeenAt, seenFrom } from './timing'
import type { Holds } from './timing'

/** The absence the page's note tells of. `endsAt` is as in `StepsNote`. */
export type ShownAbsence = Absence & { endsAt: number | null }

/** What of a look can keep a note that has ended in place. */
export type NoteHolds = Pick<Holds, 'shownSince' | 'timesAway' | 'listInput'>

type Seen = Pick<Session, 'presence' | 'lastActions' | 'ledger'>

/**
 * When the person did something under this look that ends the note they had read in it, or null. A look in another app
 * than the host's reports itself only once it ends, so until then the host counts the note as unread.
 */
export function readUnderLook(s: Seen, holds: NoteHolds): number | null {
  const back = s.presence.back ?? null
  if (back === null || back.read !== null) return null
  const movedOn = movedOnAt(s, back)
  const from = movedOn === null ? null : seenFrom(movedOn, holds)

  return from === null ? null : readAtMove(s, back, from)
}

/** `s` with its note read when `readUnderLook` says so. */
function withReadUnderLook(s: Seen, holds: NoteHolds): Seen {
  const readAt = readUnderLook(s, holds)
  const { back } = s.presence
  if (readAt === null || !back) return s

  return { ...s, presence: { ...s.presence, back: { ...back, read: { at: readAt } } } }
}

/**
 * The absence the note tells of, until the note ends. A look that shows the page then keeps it while the person's
 * pointer is on the note, or while they have been using the page since before it ended, so nothing moves under a click.
 * It keeps an unread note that ends an hour after they came back while they read it: for a look that began since they
 * last did something.
 */
export function shownAbsence(saved: Seen, now: number, holds: NoteHolds): ShownAbsence | null {
  const { shownSince, timesAway, listInput } = holds
  const s = withReadUnderLook(saved, holds)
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
