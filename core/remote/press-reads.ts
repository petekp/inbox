import { PRESS_POLL_MS } from './herdr-app'

/** How long a host may go without reading its press folder before a look says it is not taking presses. */
const PRESSES_LATE_MS = 3 * PRESS_POLL_MS

/**
 * When a host last read its press folder, and whether that was late at the last check. `at` starts when the host
 * started, so a press follower that never reads goes late too.
 */
export type PressReads = { at: number; wasLate: boolean }

export const pressReads = (startedAt: number): PressReads => ({ at: startedAt, wasLate: false })

/** Whether a host that last read its presses at `readAt` is not taking presses at `now`. Undefined reads as taking them. */
export function isNotTakingPresses(readAt: number | undefined, now: number): boolean {
  return typeof readAt === 'number' && now - readAt > PRESSES_LATE_MS
}

/**
 * Whether the reads went late, or came back, since the last call. The host publishes again when it did, so a look
 * learns of it while nothing else changes.
 */
export function hasLateChanged(reads: PressReads, now: number): boolean {
  const isLate = isNotTakingPresses(reads.at, now)
  const isChanged = isLate !== reads.wasLate
  reads.wasLate = isLate

  return isChanged
}
