import { AWAY_MS, lastHereOf, stepsAt } from '../domain/presence'
import { LOOK_MIN_MS } from '../domain/status-children'
import { isChoiceId, shownChoices, standingChoices } from '../domain/choices'
import { isReplySent, repliedChoices } from '../view/choice-reply'
import { SETTLED_MS } from '../view/timing'
import type { ActiveTurn, LastAction, Ledger, Session } from '../../types'

/** How often a running turn saves that it is still active. */
const TURN_SEEN_MS = 60_000

type Watched = { ledger: Ledger } & Pick<Session, 'presence' | 'lastActions' | 'heldRows' | 'typed'>

/**
 * The person sent a message they typed, or pressed something, at `at`. The first one after `AWAY_MS` or longer starts a
 * visit, whose note says what changed since the one before it.
 */
export function personHere<S extends Watched>(s: S, at: number): S {
  const before = lastHereOf(s)
  if (before !== null && at < before.at) return s
  const isBack = before !== null && at - before.at >= AWAY_MS
  const back = isBack ? { back: { ...before, read: null } } : {}

  return { ...s, presence: { ...s.presence, ...back, lastHere: stepsAt(s.ledger.overview, at) } }
}

/**
 * `s` with each choice the agent made alone counted as seen when it was made by `madeBy` and showed for `LOOK_MIN_MS`
 * before `endedAt`. One the page hides behind a choice kept for the person's reply has not shown yet.
 */
function choicesShown<S extends Watched>(s: S, endedAt: number, madeBy: number): S {
  const o = s.ledger.overview
  const decided = o?.decided ?? []
  const heldRows = [...s.heldRows, ...Object.keys(s.typed?.drafts ?? {})]
  const shown = shownChoices(decided, repliedChoices(s.lastActions, endedAt, heldRows))
  const hiddenAt = standingChoices(decided).flatMap(d => (shown.includes(d) ? [] : [d.at]))
  const seenUpTo = Math.min(endedAt - LOOK_MIN_MS, madeBy, ...hiddenAt.map(at => at - 1))
  const seenBefore = o?.decidedSeenAt ?? -Infinity
  const isAnyNew = decided.some(d => d.at > seenBefore && d.at <= seenUpTo)
  if (o === null || !isAnyNew) return s

  return { ...s, ledger: { ...s.ledger, overview: { ...o, decidedSeenAt: seenUpTo } } }
}

/** `s` with each reply to a choice pressed by `pressedBy` counted as seen when it showed as sent for `LOOK_MIN_MS` before `endedAt`. */
function repliesShown<S extends Watched>(s: S, endedAt: number, pressedBy: number): S {
  const seenUpTo = Math.min(endedAt - SETTLED_MS - LOOK_MIN_MS, pressedBy)
  const isNewlySeen = ([id, last]: [string, LastAction]) =>
    isChoiceId(id) && last.isResultSeen !== true && last.at <= seenUpTo && isReplySent(last, endedAt)
  const seen = Object.entries(s.lastActions).filter(isNewlySeen)
  if (seen.length === 0) return s
  const marked = seen.map(([id, last]) => [id, { ...last, isResultSeen: true as const }])

  return { ...s, lastActions: { ...s.lastActions, ...Object.fromEntries(marked) } }
}

/**
 * The Status showed from `startedAt` to `endedAt`, long enough to be a look or not. A look counts a visit's note as
 * read when it ended after the absence the note tells of, and each choice made by `choicesMadeBy` as seen, with the
 * replies sent by then.
 */
export function noteShown<S extends Watched>(s: S, startedAt: number, endedAt: number, choicesMadeBy = endedAt): S {
  const isLook = endedAt - startedAt >= LOOK_MIN_MS
  if (!isLook) return s
  const seen = repliesShown(choicesShown(s, endedAt, choicesMadeBy), endedAt, choicesMadeBy)
  const { back } = seen.presence
  const isNoteRead = back != null && back.read === null && endedAt - back.at >= AWAY_MS
  if (!isNoteRead) return seen

  return { ...seen, presence: { ...seen.presence, back: { ...back, read: stepsAt(seen.ledger.overview, endedAt) } } }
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
