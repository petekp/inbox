import type { Absence, AwayAnswer, AwayCall, AwayNote, Milestone, Session, SessionStatus, Subject } from '../../types'
import { absenceOf, AWAY_MS, lastHereOf } from './presence'
import { nameKey } from './status-limits'

/** How often a call may write sentences while the person stays away. */
export const AWAY_CALL_EVERY_MS = 60 * 60_000

/** How long a call may run, with its wait for earlier Status calls, before it counts as lost, as when its process ended. */
export const AWAY_CALL_LIMIT_MS = 3 * 60_000

/** The saved work a sentence can tell of. */
export type AwayWork = Subject | Milestone

/** A finished step a revised goal carried over, with the time it finished in place of the time of the revision. */
export function asFinished(o: SessionStatus, m: Milestone): Milestone {
  const isCarried = m.closedAt !== null && m.closedAt < m.changedAt && m.changedAt === o.goal?.setAt

  return isCarried ? { ...m, changedAt: m.closedAt ?? m.changedAt } : m
}

/**
 * The finished steps of earlier goals that the goal does not name again. One that the person does not have yet stays
 * beside an open step of its name, which is other work, until that one is done.
 */
export function pastStepsOf(o: SessionStatus): Milestone[] {
  const isNamedAgain = (past: Milestone) =>
    o.milestones.some(
      m => m.id === past.id || (nameKey(m.name) === nameKey(past.name) && (m.status === 'done' || !past.stillNeeds)),
    )

  return (o.pastSteps ?? []).filter(m => !isNamedAgain(m))
}

/** The goal's steps and `pastStepsOf`. A goal that still waits for its steps has only what finished under the goal before it. */
function stepsOf(o: SessionStatus): Milestone[] {
  const own = o.goal?.isAwaitingMilestones ? o.milestones.filter(m => m.status === 'done') : o.milestones

  return [...own.map(m => asFinished(o, m)), ...pastStepsOf(o)]
}

/** The session's work. Work that moved into other work is told of there. */
export const awayWorkOf = (o: SessionStatus): AwayWork[] => [...o.subjects.filter(x => x.into === null), ...stepsOf(o)]

/** The work `id` names now: a step that a later goal names again is that goal's step. */
export function workCited(o: SessionStatus, id: string): AwayWork | undefined {
  const past = o.pastSteps?.find(m => m.id === id)
  const namesake = past && stepsOf(o).find(m => nameKey(m.name) === nameKey(past.name))

  return awayWorkOf(o).find(x => x.id === id) ?? namesake
}

export const movedAt = (x: AwayWork): number => Math.max(x.changedAt, x.closedAt ?? -Infinity)

export const emptyAwayNote = (since: number): AwayNote => ({
  since,
  pieces: [],
  answer: null,
  held: null,
  call: null,
})

export const isAwayCallRunning = (note: AwayNote | undefined, now: number): boolean =>
  note?.call?.outcome === 'running' && now - note.call.askedAt < AWAY_CALL_LIMIT_MS

/**
 * From when on a change is new to the person: when they left, or for one who has come back, how far they had read in a
 * look before that.
 */
export const newSince = ({ at, endedAt, note }: Absence): number =>
  endedAt === undefined ? at : Math.max(at, note?.seenTo ?? -Infinity)

/** Up to when `answer` covers every change the session holds. */
export const coveredTo = (answer: AwayAnswer | null | undefined): number | undefined =>
  answer?.missesFrom === undefined ? answer?.coversTo : Math.min(answer.coversTo, answer.missesFrom - 1)

/** Whether work changed that is new to the person, after `coversTo`, up to when the sentences cover it. */
export const hasUncoveredChange = (
  o: SessionStatus,
  absence: Absence,
  coversTo: number | null | undefined,
  now: number,
): boolean => hasChangeAfter(o, absence, Math.max(newSince(absence), coversTo ?? -Infinity), now)

function hasChangeAfter(o: SessionStatus, absence: Absence, after: number, now: number): boolean {
  const until = absence.endedAt ?? absence.read?.at ?? now

  return awayWorkOf(o).some(x => movedAt(x) > after && movedAt(x) <= until)
}

/**
 * When the person came back to an absence: they typed or pressed, or a look at the Status began once they had been away
 * for `AWAY_MS`. `looks` is when each look under way began.
 */
export function cameBackAt(absence: Absence, looks: readonly number[]): number | null {
  if (absence.endedAt !== undefined) return absence.endedAt
  const onReturn = looks.filter(at => at - absence.at >= AWAY_MS)

  return onReturn.length === 0 ? null : Math.min(...onReturn)
}

/** When each look at the Status under way began, in the host's own app and in the viewers `viewerLooks` names. */
const looksUnderWay = (o: SessionStatus | null, viewerLooks: readonly number[]): readonly number[] =>
  o?.look ? [o.look.startedAt, ...viewerLooks] : viewerLooks

/** Whether a person who came back to `absence` has the Status open. A page left open since before they left does not count. */
export function isNoteWatched(o: SessionStatus, absence: Absence, viewerLooks: readonly number[]): boolean {
  const looks = looksUnderWay(o, viewerLooks)

  return looks.length > 0 && cameBackAt(absence, looks) !== null
}

const isHourPast = (call: AwayCall, now: number): boolean => now - call.askedAt >= AWAY_CALL_EVERY_MS

/**
 * Whether a person who came back at `cameAt` still gets the call for that return. Another look within the hour after a
 * return's call is the same return, and one that failed is not tried again for a look. A call of another window that
 * missed work here is not the one for this return, even when it came after `cameAt`.
 */
export function isReturnCallLeft(note: AwayNote | undefined, cameAt: number | null, now: number): boolean {
  const call = note?.call ?? null
  if (cameAt === null || call === null) return cameAt !== null
  const isWorkMissed = (note?.held ?? note?.answer)?.missesFrom !== undefined
  if (isWorkMissed && !call.isOnReturn) return true

  return call.askedAt < cameAt && (!call.isOnReturn || (call.outcome === 'answered' && isHourPast(call, now)))
}

/** Whether the newest call in `s` is one for the return under way, made since the person came back. */
export function isReturnCallMade(s: Session, now: number, viewerLooks: readonly number[]): boolean {
  const absence = absenceOf(s, now)
  const call = absence?.note?.call
  if (!absence || !call?.isOnReturn) return false
  const cameAt = cameBackAt(absence, looksUnderWay(s.ledger.overview, viewerLooks))

  return cameAt !== null && call.askedAt >= cameAt
}

/** Whether `call` gave no answer: it failed, or it ran past its limit. */
export const hasAwayCallFailed = (note: AwayNote | undefined, now: number): boolean =>
  note?.call != null && note.call.outcome !== 'answered' && !isAwayCallRunning(note, now)

/**
 * Why a call should write the sentences now, or null. `return`: the person came back to changes with no sentence.
 * `away`: work changed while they are away, between turns, and only in a session they have typed or pressed in. Apart
 * from the first call for a return, one runs at most each `AWAY_CALL_EVERY_MS`. A failed call is tried again after a
 * later turn, until a look has shown that it failed. Work that an answer from another window did not read makes only a
 * `return` call due, or two windows with other work would each call every hour. `viewerLooks` is when each viewer in
 * another app that shows the Status opened it.
 */
export function awayCallDue(s: Session, now: number, viewerLooks: readonly number[] = []): 'away' | 'return' | null {
  const o = s.ledger.overview
  const absence = absenceOf(s, now)
  if (o === null || absence === null || absence.read !== null) return null
  const { note } = absence
  const call = note?.call ?? null
  const newest = note?.held ?? note?.answer
  if (isAwayCallRunning(note, now) || !hasUncoveredChange(o, absence, coveredTo(newest), now)) return null
  const cameAt = cameBackAt(absence, looksUnderWay(o, viewerLooks))
  if (isReturnCallLeft(note, cameAt, now)) return 'return'
  const { isTurnRunning, isUpdating, turnsStarted } = s.presence
  const isReplyUnread = isTurnRunning || isUpdating || s.pending.length > 0
  const isTooSoon = call !== null && !isHourPast(call, now)
  const hasFailed = hasAwayCallFailed(note, now)
  const isRetryEarly = hasFailed && call !== null && turnsStarted <= call.turn
  if (isReplyUnread || isTooSoon || isRetryEarly) return null
  if (hasFailed && cameAt !== null) return 'return'
  const isStillAway = absence.endedAt === undefined && lastHereOf(s) !== null
  const isChangedSince = hasUncoveredChange(o, absence, newest?.coversTo, now)

  return isStillAway && isChangedSince ? 'away' : null
}
