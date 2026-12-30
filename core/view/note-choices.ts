import type { Decision } from '../../types'
import { choiceId, isChoiceId } from '../domain/choices'
import { LOOK_MIN_MS } from '../domain/status-children'
import { isHeldUnderHand, readUnderLook, shownAbsence } from './shown-absence'
import type { NoteHolds, NoteSource, ShownAbsence } from './shown-absence'

/**
 * What the page's note tells of: the absence, the choices the agent made alone that the person has not seen, and those
 * with a sent reply it keeps in place. A look that keeps the note in place draws the choices as they stood at
 * `keptSince`, and none made later. It is null when the look keeps nothing.
 */
export type NoteSubject = {
  absence: ShownAbsence | null
  isUnseen: (d: Decision) => boolean
  isReplyKept: (d: Decision) => boolean
  keptSince: number | null
}

/** When the session counted `d` as seen, or null while it has not. An earlier build saved no time for it. */
const countedAt = (d: Decision, decidedSeenAt: number): number | null =>
  d.at <= decidedSeenAt ? (d.seenAt ?? -Infinity) : null

/**
 * What the note tells of at `now`. A choice the session has counted as seen stays while `isHeldUnderHand` holds, and a
 * note kept in place gains no choice made after it ended. A choice made under the person's hand stays out by the same
 * rule until they stop, counted or not, so the note gains no row under the pointer. A look in another app counts its choices only once it ends.
 * So once the person has moved on from the absence under it, the choices they had seen by then stay out too, as they do
 * for a look the host counts itself.
 */
export function noteSubject(s: NoteSource, now: number, holds: NoteHolds): NoteSubject {
  const absence = shownAbsence(s, now, holds)
  const { decided = [], decidedSeenAt = -Infinity } = s.ledger.overview ?? {}
  const heldCounts = decided.flatMap(d => {
    const at = countedAt(d, decidedSeenAt)
    return at !== null && isHeldUnderHand(at, now, holds) ? [at] : []
  })
  const keptReplies = Object.entries(s.lastActions).flatMap(([id, { resultSeenAt }]) =>
    isChoiceId(id) && resultSeenAt !== undefined && isHeldUnderHand(resultSeenAt, now, holds)
      ? [{ id, at: resultSeenAt }]
      : [],
  )
  const absenceEnd = absence?.endsAt ?? null
  const isAbsenceKept = absenceEnd !== null && absenceEnd <= now
  const beforeHeldOut = decided.flatMap(d => (isHeldUnderHand(d.at, now, holds) ? [d.at - 1] : []))
  const kept = [...heldCounts, ...keptReplies.map(r => r.at), ...(isAbsenceKept ? [absenceEnd] : []), ...beforeHeldOut]
  const keptSince = kept.length === 0 ? null : Math.min(...kept)
  const movedOn = absence === null ? readUnderLook(s, holds) : null
  const seenUpTo = movedOn === null ? -Infinity : Math.min(movedOn.at - LOOK_MIN_MS, movedOn.hereBefore)
  const isUnseen = (d: Decision) => {
    const counted = countedAt(d, decidedSeenAt)
    if (d.at <= seenUpTo) return false
    if (keptSince === null) return counted === null

    return d.at <= keptSince && (counted === null || counted >= keptSince)
  }

  return { absence, isUnseen, isReplyKept: d => keptReplies.some(r => r.id === choiceId(d)), keptSince }
}
