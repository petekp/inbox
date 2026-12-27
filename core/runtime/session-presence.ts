import { AWAY_MS, lastHereOf, stepsAt } from '../domain/presence'
import { LOOK_MIN_MS } from '../domain/status-children'
import type { ActiveTurn, Ledger, Session } from '../../types'

/** How often a running turn saves that it is still active. */
const TURN_SEEN_MS = 60_000

type Watched = { ledger: Ledger; presence: Session['presence'] }

/**
 * The person sent a message they typed, or pressed something, at `at`. The first one after `AWAY_MS` or longer starts a
 * visit, whose note says what changed since the one before it.
 */
export function personHere<S extends Watched & Pick<Session, 'lastActions'>>(s: S, at: number): S {
  const before = lastHereOf(s)
  if (before !== null && at < before.at) return s
  const isBack = before !== null && at - before.at >= AWAY_MS
  const back = isBack ? { back: { ...before, read: null } } : {}

  return { ...s, presence: { ...s.presence, ...back, lastHere: stepsAt(s.ledger.overview, at) } }
}

/**
 * The Status showed from `startedAt` to `endedAt`. A visit's note counts as read when that was long enough to be a look
 * and ended after the absence it tells of.
 */
export function noteShown<S extends Watched>(s: S, startedAt: number, endedAt: number): S {
  const { back } = s.presence
  if (!back || back.read !== null) return s
  const isLook = endedAt - startedAt >= LOOK_MIN_MS
  const isAfterAbsence = endedAt - back.at >= AWAY_MS
  if (!isLook || !isAfterAbsence) return s

  return { ...s, presence: { ...s.presence, back: { ...back, read: stepsAt(s.ledger.overview, endedAt) } } }
}

/**
 * Saves that the running turn is active at `now`, in the process `runner`, at most once every `TURN_SEEN_MS`. The same
 * session comes back when there is nothing to save.
 */
export function turnSeen<S extends Session>(s: S, runner: ActiveTurn['runner'], now: number, id?: string): S {
  const { activeTurn: saved, isTurnRunning, turnsStarted } = s.presence
  if (!isTurnRunning) return s
  const isSameRun =
    saved?.turn === turnsStarted &&
    saved.id === id &&
    saved.runner?.pid === runner?.pid &&
    saved.runner?.startedAt === runner?.startedAt &&
    saved.runner?.machine === runner?.machine
  if (isSameRun && !saved?.isLost && now - (saved?.at ?? 0) < TURN_SEEN_MS) return s
  const activeTurn: ActiveTurn = { turn: turnsStarted, runner, at: now, ...(id === undefined ? {} : { id }) }

  return { ...s, presence: { ...s.presence, activeTurn } }
}
