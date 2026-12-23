import type { SessionKey } from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import { NO_HOLDS } from '../../core/view/timing'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import { HERDR_LOOK } from './controller'
import { isHeldNotTakingPresses } from './draw-press-reading'
import type { CachedSession } from './herdr-provider'
import type { PlaceRead, ReadClock } from './place'
import { summarize, type Read } from './provider-summary'
import { heldAfter } from './reads'
import { readView } from './screen'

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

/**
 * What the scope draws from a session: its summary, whether a read has reached it, why its file cannot be used, whether
 * its host reads presses, and the lines and pending presses of its press queue. It leaves out `writtenAt`, which a
 * summary with no file behind it takes from each read's clock.
 */
function drawnStateOf(entry: CachedSession): string {
  const { lines, outs } = entry.queue
  const pending = outs.map(o => [o.rowId, o.shown, o.pending])
  const facts = [isUnread(entry), unreadableOf(entry.held.read), isHeldNotTakingPresses(entry)]
  return JSON.stringify([{ ...entry.summary, writtenAt: 0 }, facts, lines, pending])
}

/** No read has reached the session yet. One on a machine found unreachable has had its answer. */
export function isUnread(entry: CachedSession): boolean {
  return entry.held.read === null && entry.readable === null && entry.held.unreachable === null
}

/** Builds the view of `read` as its host published it, which the clock can still change. */
function buildView(entry: CachedSession, read: Read, now: number): void {
  entry.view = readView(read, now, NO_HOLDS, {}, entry.machine)
  entry.viewEndsAt = readWakeAt(freshUi(HERDR_LOOK), entry.view, now)
}

/** Keeps what a read of `entry` gave, then ends the presses it answers. */
export async function keepRead(
  entry: CachedSession,
  got: PlaceRead,
  clock: ReadClock,
  hooks: ReadHooks,
  isNewest = () => true,
): Promise<void> {
  const drawnBefore = drawnStateOf(entry)
  const now = Date.now()
  const { queue, sessionKey } = entry
  const nextHeld = heldAfter(entry.held, got, entry.machine, now)
  const isBack = entry.held.unreachable !== null && nextHeld?.unreachable === null
  if (nextHeld !== null) {
    entry.held = nextHeld
    if (nextHeld.read?.is === 'missing') {
      entry.readable = null
      entry.view = null
      entry.viewEndsAt = null
    }
    if (nextHeld.read?.is === 'read') {
      entry.readable = nextHeld.read
      buildView(entry, nextHeld.read, now)
    }
    queue.copies.took(nextHeld.read)
  }
  const isViewOver = nextHeld === null && entry.viewEndsAt !== null && entry.viewEndsAt <= now
  if (isViewOver && entry.readable !== null) buildView(entry, entry.readable, now)
  if (nextHeld !== null) hooks.held?.(sessionKey)
  const { read, unreachable } = entry.held
  const { view } = entry
  const isAnswered = read?.is === 'read' && view !== null && unreachable === null
  if (isAnswered && isBack) queue.restartWaits()
  const isSettling = isAnswered && queue.isAwaiting()
  if (isSettling) {
    await queue.settle(view, read.lastPress, read.envelope.agent, clock.timer)
    if (!isNewest()) return
  }
  if (nextHeld !== null || isViewOver || isSettling) {
    summarize(entry, now)
    hooks.replaced?.()
  }
  if (isSettling) hooks.settled?.(sessionKey)
  if (drawnStateOf(entry) !== drawnBefore) hooks.changed?.()
}
