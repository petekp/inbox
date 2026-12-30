import type { Absence, Move, Session } from '../../types'
import { moveThatRead } from '../domain/note-read'
import { absenceOf, lastHereOf, noteEndsAt } from '../domain/presence'
import { isListInUseSince, isSeenAt, seenFrom } from './timing'
import type { Holds } from './timing'

/** The absence the page's note tells of. `endsAt` is as in `StepsNote`. */
export type ShownAbsence = Absence & { endsAt: number | null }

/** What of a look can keep a note that has ended in place. */
export type NoteHolds = Pick<Holds, 'shownSince' | 'timesAway' | 'listInput'>

export type NoteSource = Pick<Session, 'presence' | 'lastActions' | 'ledger'>

/**
 * What the person did under this look that ended the note they had read in it, or null. A look in another app than the
 * host's reports itself only once it ends, so until then the host counts the note as unread.
 */
export function readUnderLook(s: NoteSource, holds: NoteHolds): Move | null {
  const back = s.presence.back ?? null
  if (back === null || back.read !== null) return null

  return moveThatRead(s, back, at => seenFrom(at, holds))
}

/** `s` with its note read when `readUnderLook` says so. */
function withReadUnderLook(s: NoteSource, holds: NoteHolds): NoteSource {
  const move = readUnderLook(s, holds)
  const { back } = s.presence
  if (move === null || !back) return s

  return { ...s, presence: { ...s.presence, back: { ...back, read: { at: move.at } } } }
}

/**
 * Whether the person saw `endedAt` pass under this look, with the pointer on the note then and since, or using the page
 * then and since, so what ended stays and nothing moves under a click.
 */
export function isHeldUnderHand(endedAt: number, now: number, holds: NoteHolds): boolean {
  const { listInput } = holds
  const isPointerOnNote = listInput?.isOnNote === true && listInput.since <= endedAt

  return isSeenAt(endedAt, holds) && (isPointerOnNote || isListInUseSince(listInput, endedAt, now))
}

/**
 * The absence the note tells of, until the note ends. A look that shows the page then keeps it as `isHeldUnderHand`
 * says. It also keeps an unread note that ends an hour after they came back while they read it: for a look that began
 * since they last did something. A note first read by what ended it was still drawn as unread then, so it stays unread
 * while kept.
 */
export function shownAbsence(saved: NoteSource, now: number, holds: NoteHolds): ShownAbsence | null {
  const { shownSince } = holds
  const s = withReadUnderLook(saved, holds)
  const back = s.presence.back ?? null
  const endsAt = back && noteEndsAt(s, back)
  const absence = absenceOf(s, now)
  if (absence !== null) return { ...absence, endsAt: absence.endedAt === undefined ? null : endsAt }
  if (back === null || endsAt === null || !isSeenAt(endsAt, holds)) return null
  const isBeingRead = back.read === null && shownSince !== null && shownSince > (lastHereOf(s)?.at ?? -Infinity)
  if (!isBeingRead && !isHeldUnderHand(endsAt, now, holds)) return null
  const wasUnreadUntilEnd = back.read?.at === endsAt

  return { ...back, read: wasUnreadUntilEnd ? null : back.read, endsAt }
}
