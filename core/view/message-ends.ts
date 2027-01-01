import { pressesOf } from '../domain/kept-presses'
import { isListInUseSince, listUseEndsAt, SETTLED_MS, type Holds, type ListInput } from './timing'
import type { LastAction, RowNote, Session, Turns } from '../../types'

/**
 * When a press's message shown from `at` goes, or null once it has: after `SETTLED_MS`, or, while the person has been
 * using the list since before then, when they stop for FOLD_QUIET_MS, so no row moves under them.
 */
export function messageEndsAt(at: number, listInput: ListInput | null, now: number): number | null {
  const endsAt = at + SETTLED_MS
  if (now < endsAt) return endsAt

  return listInput !== null && isListInUseSince(listInput, endsAt, now) ? listUseEndsAt(listInput, now) : null
}

/**
 * When a look draws or builds again for a message shown from `at`. Null once it has gone, and while only a pointer that
 * rests on the Status page's note keeps it, since the pointer leaving is an event of its own.
 */
export function messageWakeAt(at: number, listInput: ListInput | null, now: number): number | null {
  const waitsForPointer = now >= at + SETTLED_MS && listInput?.isOnNote === true

  return waitsForPointer ? null : messageEndsAt(at, listInput, now)
}

/** When `SETTLED_MS` ends for each note and each result of an open or a copy. */
export const messageDueTimes = (
  lastActions: Record<string, LastAction>,
  notes: Record<string, Pick<RowNote, 'at'>>,
): number[] => [
  ...Object.values(notes).map(n => n.at + SETTLED_MS),
  ...Object.values(lastActions).flatMap(last =>
    pressesOf(last).flatMap(({ result }) => (result?.state === 'done' ? [result.at + SETTLED_MS] : [])),
  ),
]

/** What a press's status is read against: the turn counts, and the person's use of the list while it keeps a message. */
export type PressTurns = Turns & { listInput?: ListInput }

export function pressTurnsOf(
  { presence, lastActions }: Pick<Session, 'presence' | 'lastActions'>,
  { listInput }: Holds,
  notes: Record<string, RowNote>,
  now: number,
): PressTurns {
  const keepsMessage = messageDueTimes(lastActions, notes).some(at => at <= now && isListInUseSince(listInput, at, now))
  const turns = { turnsStarted: presence.turnsStarted, turnsApplied: presence.turnsApplied }

  return keepsMessage && listInput !== null ? { ...turns, listInput } : turns
}
