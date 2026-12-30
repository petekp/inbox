import type { Absence, ActiveTurn, AwayNote, LastHere, Move, Presence, Session, TurnEnd, TypedTime } from '../../types'
import type { DelegateRead } from '../remote/hc-terminals'
import type { ListInput } from '../view/timing'
import { isAgentMessage } from './conversation'

/** How long the person sends no message and presses nothing before they count as away. */
export const AWAY_MS = 4 * 60 * 60_000

/** How long a note nobody read stays after the person came back. */
export const UNREAD_NOTE_MS = 60 * 60_000

/**
 * How much later than saved the start of a turn's process may read before another process has taken its pid. A clock
 * correction moves the start `ps` gives, and a wrong answer would say that a running agent stopped.
 */
export const RUNNER_START_SLACK_MS = 60_000

/** The list use in `raw`, or null when `raw` is absent or is not one. */
export function listInputOf(raw: unknown): ListInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { since, last, isOnNote } = raw as Record<string, unknown>
  const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

  if (!isTime(since) || !isTime(last)) return null

  return isOnNote === true ? { since, last, isOnNote } : { since, last }
}

/** The turn that ran when `p` was saved, or null when none did or its host saved nothing about it. */
export function openTurn(p: Presence): ActiveTurn | null {
  const t = p.activeTurn
  if (!t || t.isLost || !p.isTurnRunning) return null

  return t.turn === p.turnsStarted ? t : null
}

/**
 * The saved turn when it was cut off and is still the newest one, or null. An earlier build can start or end a turn and
 * leave this field as it was.
 */
function cutTurn(p: Presence): ActiveTurn | null {
  const t = p.activeTurn
  if (!t || p.isTurnRunning) return null
  const isNewestTurn = t.turn === p.turnsStarted
  const hasEndedSince = p.lastReplyAt !== null && p.lastReplyAt >= t.at

  return isNewestTurn && !hasEndedSince ? t : null
}

/** The turn that stopped with no end, or null. */
export function lostTurn(p: Presence): ActiveTurn | null {
  const t = cutTurn(p)

  return t?.isLost ? t : null
}

/** The turn a host cut off and kept, since it does not know yet whether the turn's process ended before the turn did. */
export function undecidedTurn(p: Presence): ActiveTurn | null {
  const t = cutTurn(p)

  return t && !t.isLost ? t : null
}

/** How the newest turn ended, or null when it runs or no host said. */
export function newestTurnEnd(p: Presence): TurnEnd | null {
  const e = p.lastTurnEnd
  if (!e || p.isTurnRunning) return null

  return e.turn === p.turnsStarted && e.at === p.lastReplyAt ? e : null
}

/**
 * When the person sent `text`, for a host that hears a message as the person sends it. Null for a message another agent
 * typed, which no presses go by. The host leaves out its own commands, which may never reach the agent.
 */
export const typedAt = (text: string, at: number, since = 0): TypedTime | null =>
  isAgentMessage(text) ? null : { at, since }

/**
 * When the person sent `text`, for a host that hears a message only as the agent reads it, at `at`. Null while a turn
 * runs, and after one cut off at an unknown time, since the person may have typed it before a press they made during
 * that turn.
 */
export function typedSinceTurn(s: Session, text: string, at: number): TypedTime | null {
  const cutOffAt = s.turn.cutOff ? s.turn.cutOff.at : 0
  if (s.presence.isTurnRunning || cutOffAt === undefined) return null

  return typedAt(text, at, Math.max(s.presence.lastReplyAt ?? 0, cutOffAt))
}

/** Whether the person made a press at `pressedAt` before the message they sent at `typed`. */
export const isPressedBefore = ({ at, since }: TypedTime, pressedAt: number): boolean =>
  since <= pressedAt && pressedAt < at

type Seen = Pick<Session, 'presence' | 'lastActions'>

/** The action of a PR's Dismiss, which a fetch also saves when it finds the PR merged or closed. */
const PR_DISMISS = 'pr-dismiss'

/** The person's last message or press. */
export function lastHereOf({ presence, lastActions }: Seen): LastHere | null {
  const saved = presence.lastHere ?? null
  const presses = Object.values(lastActions).filter(a => a.action !== PR_DISMISS)
  const at = Math.max(presence.lastTypedMessageAt ?? -Infinity, ...presses.map(a => a.at))
  if (saved && saved.at >= at) return saved

  return at === -Infinity ? null : { at }
}

/** Where the person last left the session: their last message or press, else the launch of a delegate session they never came to. */
export function leftAtOf(s: Seen): LastHere | null {
  const launchedAt = s.presence.launchedAt ?? null

  return lastHereOf(s) ?? (launchedAt === null ? null : { at: launchedAt })
}

/**
 * Whether the prompt that has just arrived in `s` launched it as a delegate session: the first one, before any turn
 * ended and before the person did anything there. When the lookup could not say whether the session is a delegate, the
 * prompt counts as the person's, so their own session never loses its first message.
 */
export function isLaunchPrompt(s: Seen, delegate: DelegateRead): boolean {
  const isDelegate = delegate !== null && delegate !== 'unread'
  const isFirstPrompt = s.presence.lastReplyAt === null && (s.presence.launchedAt ?? null) === null

  return isDelegate && isFirstPrompt && lastHereOf(s) === null
}

/** What is kept to tell the person what changed since `here`, when they were last here. */
export function noteSince({ presence }: Pick<Session, 'presence'>, here: LastHere): AwayNote | undefined {
  const note = presence.awayNote ?? undefined

  return note?.since === here.at ? note : undefined
}

/** What the person did outside the note on `back`, oldest first, up to what ended it. */
export function movesOf(s: Seen, back: Absence): Move[] {
  if (back.moves !== undefined) return back.moves
  const here = lastHereOf(s)

  return here === null ? [] : [{ at: here.at, hereBefore: here.at }]
}

/**
 * When the note on `back` ends, or null while nothing has set that. A note they read ends when they next do something
 * outside it. One they did not read ends `UNREAD_NOTE_MS` after they came back, once they have done something since.
 */
export function noteEndsAt(s: Seen, back: Absence): number | null {
  const { read, endedAt } = back
  if (endedAt === undefined) return null
  const moves = movesOf(s, back)
  if (read !== null) return moves.find(m => m.at >= read.at)?.at ?? null
  const last = moves.at(-1)

  return last && last.at > endedAt ? Math.max(endedAt + UNREAD_NOTE_MS, last.at) : null
}

export function isNoteOver(s: Seen, back: Absence, at: number): boolean {
  const endsAt = noteEndsAt(s, back)

  return endsAt !== null && endsAt <= at
}

/** The absence the Status tells the person about: the one still going on, else the last one until its note ends. */
export function absenceOf(s: Seen, now: number): Absence | null {
  const here = leftAtOf(s)
  if (here === null || now - here.at < AWAY_MS) {
    const back = s.presence.back ?? null
    return back === null || isNoteOver(s, back, now) ? null : back
  }
  const note = noteSince(s, here)

  return { ...here, read: null, ...(note ? { note } : {}) }
}
