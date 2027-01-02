import { absenceOf, AWAY_MS, isNoteOver, lastHereOf, leftAtOf, movesOf, noteSince } from '../domain/presence'
import { awayWorkOf, coveredTo, emptyAwayNote, hasUncoveredChange, movedAt } from '../domain/away-note'
import { isToldBy, moveThatRead, noteShownFrom } from '../domain/note-read'
import { sliceHead } from '../domain/text'
import { LOOK_MIN_MS } from '../domain/status-children'
import { choiceId, isChoiceId } from '../domain/choices'
import { isReplySent } from '../view/choice-reply'
import { countedChoices } from '../view/counted-choices'
import { SETTLED_MS } from '../view/timing'
import type { ListInput } from '../view/timing'
import type {
  Absence,
  ActiveTurn,
  AwayNote,
  Decision,
  Exchange,
  LastAction,
  LastHere,
  Ledger,
  Move,
  Session,
  SessionStatus,
} from '../../types'

/** How often a running turn saves that it is still active. */
const TURN_SEEN_MS = 60_000

type Watched = { ledger: Ledger } & Pick<Session, 'presence' | 'lastActions'>

/** The absence from `before` that a message or press ended at `at`. Its note is read, and stays whole, when nothing changed since they looked. */
function cameBack(s: Watched, before: LastHere, at: number, isInNote: boolean): Absence {
  const note = noteSince(s, before)
  const back: Absence = {
    ...before,
    read: null,
    endedAt: at,
    moves: isInNote ? [] : [{ at, hereBefore: before.at }],
    ...(note ? { note } : {}),
  }
  const o = s.ledger.overview
  const hasNews = o !== null && hasUncoveredChange(o, back, null, at)
  if (note?.seenTo === undefined || hasNews) return back
  const { seenTo: _, ...wholeNote } = note

  return { ...back, read: { at }, note: wholeNote }
}

/** How many of the person's last moves an absence keeps. A note they never read can see an hour of them. */
const MOVES_KEPT = 20

/**
 * The person sent a message they typed, or pressed something, at `at`. The first one after `AWAY_MS` or longer starts a
 * visit, whose note says what changed since the one before it. A later one ends that note, as
 * `core/domain/presence.ts:noteEndsAt` says, unless it is a press in the note itself.
 */
export function personHere<S extends Watched>(s: S, at: number, isInNote = false): S {
  const before = leftAtOf(s)
  if (before !== null && at < before.at) return s
  const last = s.presence.back ?? null
  const isBack = before !== null && at - before.at >= AWAY_MS
  const move: Move = { at, hereBefore: before?.at ?? at }
  const keepsEnd = isInNote || (last !== null && isNoteOver(s, last, at))
  const back = isBack
    ? cameBack(s, before, at, isInNote)
    : last && { ...last, moves: keepsEnd ? movesOf(s, last) : [...movesOf(s, last), move].slice(-MOVES_KEPT) }
  const { awayNote: _, ...presence } = s.presence

  return { ...s, presence: { ...presence, ...(back ? { back } : {}), lastHere: { at } } }
}

/** `s` with each choice `ids` names marked as one whose own line showed for `LOOK_MIN_MS`. */
export function choicesListed<S extends Pick<Watched, 'ledger'>>(s: S, ids: readonly string[]): S {
  const o = s.ledger.overview
  const isNewlyListed = (d: Decision) => d.wasListed !== true && ids.includes(choiceId(d))
  if (!o?.decided?.some(isNewlyListed)) return s
  const decided = o.decided.map(d => (isNewlyListed(d) ? { ...d, wasListed: true as const } : d))

  return { ...s, ledger: { ...s.ledger, overview: { ...o, decided } } }
}

/**
 * `s` after the page showed the line with the choices for which `isLineShown` holds, until `endedAt`. Each one that was
 * listed counts as seen, and each other one starts its last day on the page.
 */
function choicesShown<S extends Watched>(s: S, endedAt: number, isLineShown: (d: Decision) => boolean): S {
  const o = s.ledger.overview
  const seenBefore = o?.decidedSeenAt ?? -Infinity
  const isCounted = (d: Decision) => d.seenAt !== undefined || d.at <= seenBefore
  const withSight = (d: Decision): Decision => {
    if (isCounted(d) || !isLineShown(d)) return d
    if (d.wasListed) return { ...d, seenAt: endedAt }

    return d.lineSeenAt === undefined ? { ...d, lineSeenAt: endedAt } : d
  }
  const decided = o?.decided?.map(withSight)
  if (!o || !decided || decided.every((d, n) => d === o.decided?.[n])) return s
  const firstLeft = decided.findIndex(d => !isCounted(d))
  const lastCounted = (firstLeft < 0 ? decided : decided.slice(0, firstLeft)).at(-1)
  const decidedSeenAt = Math.max(seenBefore, lastCounted?.at ?? -Infinity)
  const seenTo = decidedSeenAt === -Infinity ? {} : { decidedSeenAt }

  return { ...s, ledger: { ...s.ledger, overview: { ...o, decided, ...seenTo } } }
}

/** `s` with each reply to a choice pressed by `pressedBy` counted as seen when it showed as sent for `LOOK_MIN_MS` before `endedAt`. */
function repliesShown<S extends Watched>(s: S, endedAt: number, pressedBy: number): S {
  const seenUpTo = Math.min(endedAt - SETTLED_MS - LOOK_MIN_MS, pressedBy)
  const isNewlySeen = ([id, last]: [string, LastAction]) =>
    isChoiceId(id) && last.isResultSeen !== true && last.at <= seenUpTo && isReplySent(last, endedAt)
  const seen = Object.entries(s.lastActions).filter(isNewlySeen)
  if (seen.length === 0) return s
  const marked = seen.map(([id, last]) => [id, { ...last, isResultSeen: true as const, resultSeenAt: endedAt }])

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
 * `after` with the note counted as read by a look from `startedAt` to `endedAt` that showed all the note in `before`
 * says. They have read the note by the time they do something under the look, so a look another app reports late still
 * ends it then, and brings back none that ended. While they have done nothing since they left, the note stays unread and
 * holds how far they have read.
 */
function withNoteRead<S extends Watched>(before: Watched, after: S, startedAt: number, endedAt: number): S {
  const absence = absenceOf(before, startedAt)
  if (absence === null || absence.read !== null) return after
  const isShown = endedAt - noteShownFrom(absence, startedAt) >= LOOK_MIN_MS
  if (!isShown || !isToldBy(absence.note, absence, after, endedAt)) return after
  const { back } = after.presence
  if (absence.endedAt === undefined) {
    const seenTo = Math.max(absence.note?.seenTo ?? -Infinity, coveredTo(absence.note?.answer) ?? endedAt)
    const note = { ...(noteSince(after, absence) ?? emptyAwayNote(absence.at)), seenTo }
    return { ...after, presence: { ...after.presence, awayNote: note } }
  }
  if (!back || isNoteOver(before, absence, endedAt)) return after
  const readBy = moveThatRead(before, absence, at => (at <= endedAt ? startedAt : null))
  const read = { at: readBy?.at ?? endedAt }

  return { ...after, presence: { ...after.presence, back: { ...back, moves: movesOf(before, absence), read } } }
}

/** A look at the Status, or the part of one up to a message or press at `endedAt`. `listInput` is the person's use of the page then. */
type CountedLook = { startedAt: number; endedAt: number; choicesMadeBy: number; listInput: ListInput | null }

/**
 * What `look` showed, counted as seen in `after`. `before` is the session the look drew. A choice the person's use of the
 * page still kept out `LOOK_MIN_MS` before the end was not shown long enough to count. That use can have begun in an
 * earlier look, when they left the app and came back with the pointer still on the page.
 */
function lookCounted<S extends Watched>(before: Watched, after: S, look: CountedLook): S {
  const { startedAt, endedAt, choicesMadeBy, listInput } = look
  if (endedAt - startedAt < LOOK_MIN_MS) return after
  const drawnBy = endedAt - LOOK_MIN_MS
  const shownSince = Math.min(startedAt, listInput?.since ?? startedAt)
  const isMadeInTime = (d: Decision) => d.at <= Math.min(drawnBy, choicesMadeBy)
  const { overview } = after.ledger
  const drawn = { ...overview, decided: (overview?.decided ?? []).filter(isMadeInTime) }
  const counted = countedChoices(drawn, drawnBy, { shownSince, listInput })
  const isLineShown = (d: Decision) => isMadeInTime(d) && (d.wasListed === true || counted.includes(d))
  const seen = repliesShown(choicesShown(after, endedAt, isLineShown), endedAt, choicesMadeBy)

  return withNoteRead(before, seen, startedAt, endedAt)
}

/** The person's use of the page in the look under way, as its tab last sent it. */
export const lookInput = (s: Pick<Session, 'ledger'>): ListInput | null => s.ledger.overview?.look?.listInput ?? null

/**
 * The person pressed something at `at`. With the Status open, they have read its note by then, and seen the choices made
 * before they were last here. Sentences that arrived under the look stay folded, so nothing moves under the press.
 * `listInput` is as in `CountedLook`.
 */
export function personPressed<S extends Watched>(
  s: S,
  at: number,
  isInNote: boolean,
  listInput: ListInput | null = lookInput(s),
): S {
  const startedAt = s.ledger.overview?.look?.startedAt ?? null
  const choicesMadeBy = lastHereOf(s)?.at ?? -Infinity
  const look = startedAt === null || isInNote ? null : { startedAt, endedAt: at, choicesMadeBy, listInput }
  const read = look === null ? s : lookCounted(s, s, look)

  return personHere(read, at, isInNote)
}

/**
 * The Status showed from `startedAt` to `endedAt`, long enough to be a look or not. A look counts the note as read, as
 * `withNoteRead` says, and each choice made by `choicesMadeBy` as seen, with the replies sent by then.
 */
export function noteShown<S extends Watched>(
  s: S,
  startedAt: number,
  endedAt: number,
  choicesMadeBy = endedAt,
  listInput: ListInput | null = null,
): S {
  return lookCounted(s, heldAnswerReleased(s), { startedAt, endedAt, choicesMadeBy, listInput })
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
