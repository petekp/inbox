import type { SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import type { CachedSession } from './cached-session'
import { isHeldNotTakingPresses } from './draw-press-reading'
import type { ReadClock } from './place'
import { summarize } from './provider-summary'

/** What a read of session `key` tells its caller, in this order. */
export type ReadHooks = {
  /** It changed what the provider holds: the session's file, or whether its machine answers. */
  held?(key: SessionKey): void
  /** It replaced what the provider holds of a session, which the rows of several sessions are built from. */
  replaced?(): void
  /** It checked the presses out, and may have ended some. */
  settled?(key: SessionKey): void
  /** It changed what the scope draws. */
  changed?(): void
}

/** The lines and pending presses the scope draws from a session's press queue. */
const pressesOf = ({ queue: { lines, outs } }: CachedSession): string =>
  JSON.stringify([lines, outs.map(o => [o.rowId, o.shown, o.pending])])

/** Whether a read has reached the session, why its file cannot be used, and whether its host reads presses. */
const marksOf = (entry: CachedSession): string =>
  JSON.stringify([isUnread(entry), unreadableOf(entry.held.read), isHeldNotTakingPresses(entry)])

/** Whether two summaries draw the same. A summary with no file behind it takes `writtenAt` from each read's clock. */
const isSameSummary = (a: SessionSummary, b: SessionSummary): boolean =>
  a === b || JSON.stringify({ ...a, writtenAt: 0 }) === JSON.stringify({ ...b, writtenAt: 0 })

/** No read has reached the session yet. One on a machine found unreachable has had its answer. */
export function isUnread(entry: CachedSession): boolean {
  return entry.held.read === null && entry.readable === null && entry.held.unreachable === null
}

/**
 * Tells this pane what changed in the stored session since it last heard, whichever pane's read changed it, then ends
 * the pane's presses the last read answers.
 */
export async function hearStored(
  entry: CachedSession,
  clock: ReadClock,
  hooks: ReadHooks,
  isNewest = () => true,
): Promise<void> {
  const { stored, queue, sessionKey, summary, heard } = entry
  const presses = pressesOf(entry)
  const now = Date.now()
  const { heldChanges } = stored
  const { read, unreachable } = stored.held
  entry.heard = { ...heard, heldChanges, isUnreachable: unreachable !== null }
  if (heard.heldChanges !== heldChanges) {
    queue.copies.took(read)
    hooks.held?.(sessionKey)
  }
  const { view } = stored
  const isAnswered = read?.is === 'read' && view !== null && unreachable === null
  if (isAnswered && heard.isUnreachable) queue.restartWaits()
  const isSettling = isAnswered && queue.isAwaiting()
  if (isSettling) {
    await queue.settle(view, read.lastPress, read.envelope.agent, clock.timer)
    if (!isNewest()) return
  }
  if (entry.summarized !== stored.revision || isSettling) {
    summarize(entry, now)
    hooks.replaced?.()
  }
  if (isSettling) hooks.settled?.(sessionKey)
  const marks = marksOf(entry)
  const isChanged = marks !== heard.marks || pressesOf(entry) !== presses || !isSameSummary(entry.summary, summary)
  entry.heard = { ...entry.heard, marks }
  if (isChanged) hooks.changed?.()
}
