import type { Absence, AwayCall, AwayNote, Milestone, Session, SessionStatus, Subject } from '../../types'
import { absenceOf, AWAY_MS, lastHereOf } from './presence'
import { nameKey } from './status-limits'

/** How often a call may write sentences while the person stays away. */
export const AWAY_CALL_EVERY_MS = 60 * 60_000

/** How long a call may run, with its wait for earlier Status calls, before it counts as lost, as when its process ended. */
export const AWAY_CALL_LIMIT_MS = 3 * 60_000

/** The saved work a sentence can tell of. */
export type AwayWork = Subject | Milestone

/** A finished step a revised goal carried over, with the time it finished in place of the time of the revision. */
function asFinished(o: SessionStatus, m: Milestone): Milestone {
  const isCarried = m.closedAt !== null && m.closedAt < m.changedAt && m.changedAt === o.goal?.setAt

  return isCarried ? { ...m, changedAt: m.closedAt ?? m.changedAt } : m
}

/**
 * The goal's steps, and the finished ones of earlier goals that it does not name again. A goal that still waits for its
 * steps has only what finished under the goal before it.
 */
function stepsOf(o: SessionStatus): Milestone[] {
  const own = o.goal?.isAwaitingMilestones ? o.milestones.filter(m => m.status === 'done') : o.milestones
  const isNamedAgain = (past: Milestone) =>
    o.milestones.some(m => m.id === past.id || nameKey(m.name) === nameKey(past.name))

  return [...own.map(m => asFinished(o, m)), ...(o.pastSteps ?? []).filter(m => !isNamedAgain(m))]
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

/** Whether work changed that is new to the person, after `coversTo`, which is when the sentences read it. */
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
 * return's call is the same return, and one that failed is not tried again for a look.
 */
export function isReturnCallLeft(call: AwayCall | null, cameAt: number | null, now: number): boolean {
  if (cameAt === null || call === null) return cameAt !== null

  return call.askedAt < cameAt && (!call.isOnReturn || (call.outcome === 'answered' && isHourPast(call, now)))
}

/** Whether `call` gave no answer: it failed, or it ran past its limit. */
export const hasAwayCallFailed = (note: AwayNote | undefined, now: number): boolean =>
  note?.call != null && note.call.outcome !== 'answered' && !isAwayCallRunning(note, now)

/**
 * Why a call should write the sentences now, or null. `return`: the person came back to changes with no sentence.
 * `away`: work changed while they are away, between turns, and only in a session they have typed or pressed in. Apart
 * from the first call for a return, one runs at most each `AWAY_CALL_EVERY_MS`. A failed call is tried again after a
 * later turn, until a look has shown that it failed. `viewerLooks` is when each viewer in another app that shows the
 * Status opened it.
 */
export function awayCallDue(s: Session, now: number, viewerLooks: readonly number[] = []): 'away' | 'return' | null {
  const o = s.ledger.overview
  const absence = absenceOf(s, now)
  if (o === null || absence === null || absence.read !== null) return null
  const { note } = absence
  const call = note?.call ?? null
  const coversTo = (note?.held ?? note?.answer)?.coversTo
  if (isAwayCallRunning(note, now) || !hasUncoveredChange(o, absence, coversTo, now)) return null
  const cameAt = cameBackAt(absence, looksUnderWay(o, viewerLooks))
  if (isReturnCallLeft(call, cameAt, now)) return 'return'
  const { isTurnRunning, isUpdating, turnsStarted } = s.presence
  const isReplyUnread = isTurnRunning || isUpdating || s.pending.length > 0
  const isTooSoon = call !== null && !isHourPast(call, now)
  const hasFailed = hasAwayCallFailed(note, now)
  const isRetryEarly = hasFailed && call !== null && turnsStarted <= call.turn
  if (isReplyUnread || isTooSoon || isRetryEarly) return null
  if (hasFailed && cameAt !== null) return 'return'
  const isStillAway = absence.endedAt === undefined && lastHereOf(s) !== null

  return isStillAway ? 'away' : null
}
