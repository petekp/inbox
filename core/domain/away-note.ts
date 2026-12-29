import type { Absence, AwayNote, Milestone, Session, SessionStatus, Subject } from '../../types'
import { absenceOf, AWAY_MS, lastHereOf } from './presence'

/** How often a call may write sentences while the person stays away. */
export const AWAY_CALL_EVERY_MS = 60 * 60_000

/** How long a call may run, with its wait for earlier Status calls, before it counts as lost, as when its process ended. */
export const AWAY_CALL_LIMIT_MS = 3 * 60_000

/** The saved work a sentence can tell of. */
export type AwayWork = Subject | Milestone

/** The session's work. Work that moved into other work is told of there. */
export function awayWorkOf(o: SessionStatus): AwayWork[] {
  const milestones = o.goal?.isAwaitingMilestones ? [] : o.milestones

  return [...o.subjects.filter(x => x.into === null), ...milestones]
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

/** Whether work changed while the person was away, after `coversTo`, which is when the sentences read it. */
export const hasUncoveredChange = (
  o: SessionStatus,
  absence: Absence,
  coversTo: number | null | undefined,
  now: number,
): boolean => hasChangeAfter(o, absence, Math.max(absence.at, coversTo ?? -Infinity), now)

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

/**
 * Why a call should write the sentences now, or null. `away`: work changed while the person is away, at most each
 * `AWAY_CALL_EVERY_MS`, between turns, and only in a session they have typed or pressed in. `return`: they came back
 * to changes with no sentence. A failed call is tried again after a later turn. `viewerLooks` is when each viewer in
 * another app that shows the Status opened it.
 */
export function awayCallDue(s: Session, now: number, viewerLooks: readonly number[] = []): 'away' | 'return' | null {
  const o = s.ledger.overview
  const absence = absenceOf(s, now)
  if (o === null || absence === null || absence.read !== null) return null
  const { note } = absence
  const call = note?.call ?? null
  const coversTo = (note?.held ?? note?.answer)?.coversTo
  if (isAwayCallRunning(note, now) || !hasUncoveredChange(o, absence, coversTo, now)) return null
  const cameAt = cameBackAt(absence, o.look ? [o.look.startedAt, ...viewerLooks] : viewerLooks)
  const isFirstSinceReturn = cameAt !== null && (call === null || call.askedAt < cameAt)
  if (isFirstSinceReturn) return 'return'
  const { isTurnRunning, isUpdating, turnsStarted } = s.presence
  const isReplyUnread = isTurnRunning || isUpdating || s.pending.length > 0
  const hasFailed = call !== null && call.outcome !== 'answered'
  if (isReplyUnread || (hasFailed && turnsStarted <= call.turn)) return null
  if (hasFailed && cameAt !== null) return 'return'
  const isStillAway = absence.endedAt === undefined && lastHereOf(s) !== null
  const isHourPast = call === null || now - call.askedAt >= AWAY_CALL_EVERY_MS

  return isStillAway && isHourPast ? 'away' : null
}
