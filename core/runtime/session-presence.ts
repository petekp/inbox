import { AWAY_MS, leftAtOf, noteSince, stepsAt } from '../domain/presence'
import {
  awayWorkOf,
  emptyAwayNote,
  hasAwayCallFailed,
  hasUncoveredChange,
  isAwayCallRunning,
  movedAt,
} from '../domain/away-note'
import { sliceHead } from '../domain/text'
import { LOOK_MIN_MS } from '../domain/status-children'
import { isChoiceId } from '../domain/choices'
import { isReplySent } from '../view/choice-reply'
import { SETTLED_MS } from '../view/timing'
import type { Absence, ActiveTurn, AwayNote, Exchange, LastAction, Ledger, Session, SessionStatus } from '../../types'

/** How often a running turn saves that it is still active. */
const TURN_SEEN_MS = 60_000

type Watched = { ledger: Ledger } & Pick<Session, 'presence' | 'lastActions'>

/**
 * The person sent a message they typed, or pressed something, at `at`. The first one after `AWAY_MS` or longer starts a
 * visit, whose note says what changed since the one before it.
 */
export function personHere<S extends Watched>(s: S, at: number): S {
  const before = leftAtOf(s)
  if (before !== null && at < before.at) return s
  const isBack = before !== null && at - before.at >= AWAY_MS
  const note = isBack ? noteSince(s, before) : undefined
  const back = isBack ? { back: { ...before, read: null, endedAt: at, ...(note ? { note } : {}) } } : {}
  const { awayNote: _, ...presence } = s.presence

  return { ...s, presence: { ...presence, ...back, lastHere: stepsAt(s.ledger.overview, at) } }
}

/**
 * `s` with each choice the agent made alone counted as seen when it was made by `madeBy` and showed for `LOOK_MIN_MS`
 * before `endedAt`.
 */
function choicesShown<S extends Watched>(s: S, endedAt: number, madeBy: number): S {
  const o = s.ledger.overview
  const decided = o?.decided ?? []
  const seenUpTo = Math.min(endedAt - LOOK_MIN_MS, madeBy)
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

/** The replies kept for one absence, and how much of each. */
const PIECES_KEPT = 12
const PIECE_CHARS = 500

const newestMove = (o: SessionStatus | null): number =>
  o === null ? -Infinity : Math.max(-Infinity, ...awayWorkOf(o).map(movedAt))

/**
 * `after`, a session a Status answer has just been applied to, with the start of the reply it read kept for the person
 * when the answer finished or changed work. `before` is the Status it was applied to.
 */
export function withReplyKept<S extends Session>(
  before: SessionStatus | null,
  after: S,
  { reply }: Pick<Exchange, 'reply'>,
  now: number,
): S {
  const here = leftAtOf(after)
  const text = sliceHead(reply.replace(/\s+/g, ' ').trim(), PIECE_CHARS)
  const isWorkChanged = newestMove(after.ledger.overview) > newestMove(before)
  if (here === null || text === '' || !isWorkChanged) return after
  const note = noteSince(after, here) ?? emptyAwayNote(here.at)
  const awayNote = { ...note, pieces: [...note.pieces, { at: now, text }].slice(-PIECES_KEPT) }

  return { ...after, presence: { ...after.presence, awayNote } }
}

const released = (note: AwayNote): AwayNote => (note.held ? { ...note, answer: note.held, held: null } : note)

/** `s` with the sentences that arrived under an earlier look ready to show, as a look ends or a new one starts. */
export function heldAnswerReleased<S extends Pick<Session, 'presence'>>(s: S): S {
  const { awayNote, back } = s.presence
  const isHeld = Boolean(awayNote?.held ?? back?.note?.held)
  if (!isHeld) return s
  const presence = {
    ...s.presence,
    ...(awayNote ? { awayNote: released(awayNote) } : {}),
    ...(back?.note ? { back: { ...back, note: released(back.note) } } : {}),
  }

  return { ...s, presence }
}

/**
 * Whether a look that ended at `endedAt` told the person all that `note`, as the look drew it, will say of `absence`. That
 * a call failed is all it will say of the changes that call read.
 */
function isToldBy(note: AwayNote | undefined, absence: Absence, { ledger }: Watched, endedAt: number): boolean {
  const isStillWriting = Boolean(note?.held) || isAwayCallRunning(note, endedAt)
  const hasChange = ledger.overview !== null && hasUncoveredChange(ledger.overview, absence, null, endedAt)

  return !isStillWriting && (!hasChange || Boolean(note?.answer) || hasAwayCallFailed(note, endedAt))
}

/**
 * The Status showed from `startedAt` to `endedAt`, long enough to be a look or not. A look counts a visit's note as
 * read when it ended after the absence the note tells of and the look drew its sentences, and each choice
 * made by `choicesMadeBy` as seen, with the replies sent by then.
 */
export function noteShown<S extends Watched>(s: S, startedAt: number, endedAt: number, choicesMadeBy = endedAt): S {
  const ready = heldAnswerReleased(s)
  const isLook = endedAt - startedAt >= LOOK_MIN_MS
  if (!isLook) return ready
  const seen = repliesShown(choicesShown(ready, endedAt, choicesMadeBy), endedAt, choicesMadeBy)
  const { back } = seen.presence
  const isNoteRead =
    back != null &&
    back.read === null &&
    isToldBy(s.presence.back?.note, back, seen, endedAt) &&
    endedAt - back.at >= AWAY_MS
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
