import type { SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { unreadableOf } from '../../core/remote/unreadable'
import type { HomeKey } from './session-homes'
import type { CachedSession } from './cached-session'
import { isHeldNotTakingPresses } from './draw-press-reading'
import { ownStep } from './own-step'
import type { SessionStore } from './session-store'
import type { ReadClock } from './place'
import { summarize } from './provider-summary'
import { rowsOnTheirWay } from './settled-views'
import { takePointDrafts } from './typed-saves'

/** What a read of session `key` tells its caller, in this order. */
export type ReadHooks = {
  /** It changed what the provider holds: the session's file, or whether its machine answers. */
  held?(key: SessionKey, home: HomeKey): void
  /** It found how a press the person made went. */
  heardOfPress?(): void
  /** It checked the presses out, and may have ended some. */
  settled?(key: SessionKey, home: HomeKey): void
  /** It changed what the scope draws. */
  changed?(): void
  /** It changed what the scope draws, which the draw at the end of its round shows. */
  changeWaits?(): void
  /** It ended, whatever it found. It began at `begunAt`. */
  ended?(key: SessionKey, begunAt: number): void
}

/** The lines and pending presses the scope draws from a session's press queue. */
const pressesOf = ({ queue: { lines, outs } }: CachedSession): string =>
  JSON.stringify([lines, outs.map(o => [o.rowId, o.shown, o.pending])])

/**
 * Whether a read has reached the session, why its file cannot be used, whether its host reads presses, and how far the
 * message of each row a press settled has come.
 */
const marksOf = (entry: CachedSession): string => {
  const sent = rowsOnTheirWay(entry).map(({ row, state }) => [row.id, state])
  return JSON.stringify([isUnread(entry), unreadableOf(entry.held.read), isHeldNotTakingPresses(entry), sent])
}

/** Whether two summaries draw the same. A summary with no file behind it takes `writtenAt` from each read's clock. */
const isSameSummary = (a: SessionSummary, b: SessionSummary): boolean =>
  a === b || JSON.stringify({ ...a, writtenAt: 0 }) === JSON.stringify({ ...b, writtenAt: 0 })

/** Reads the words typed for the session, so its first draw counts the answers to points not sent yet. */
export async function readTyped({ typed }: SessionStore, entry: CachedSession): Promise<void> {
  if (typed === null) return
  await typed.read(entry)
  takePointDrafts(entry, typed.at(entry).typed)
}

/** No read has reached the session yet. One on a machine found unreachable has had its answer. */
export function isUnread(entry: CachedSession): boolean {
  return entry.held.read === null && entry.readable === null && entry.held.unreachable === null
}

/**
 * Tells this pane what changed in the stored session since it last heard, whichever pane's read changed it, then ends
 * the pane's presses the last read answers. The page on show and the summary each get a step of their own. After Herdr
 * cuts one off, the next read that is due tells the pane all of it again.
 */
export async function hearStored(
  entry: CachedSession,
  clock: ReadClock,
  hooks: ReadHooks,
  isNewest = () => true,
): Promise<void> {
  const { stored, queue, sessionKey, summary, heard } = entry
  const { revision } = stored
  const isRetelling = entry.tries.isCut
  if (!entry.tries.isDue(revision, Date.now())) return
  const inStep = async (work: () => void): Promise<boolean> => {
    const step = await ownStep(work, clock)
    if (step === null) entry.tries.cutOff(revision, Date.now())
    return step !== null && isNewest()
  }
  const presses = pressesOf(entry)
  // A second pane can replace the shared read during the step. Settle only against a file this pane has heard.
  while (entry.heard.heldChanges !== stored.heldChanges) {
    let heldChanges = stored.heldChanges
    const isTold = await inStep(() => {
      if (!isNewest()) return
      heldChanges = stored.heldChanges
      queue.copies.took(stored.held.read)
      hooks.held?.(sessionKey, entry.homeKey)
    })
    if (!isTold) return
    entry.heard = { ...entry.heard, heldChanges }
  }
  const { read, unreachable } = stored.held
  entry.heard = { ...entry.heard, isUnreachable: unreachable !== null }
  const { view } = stored
  const isAnswered = read?.is === 'read' && view !== null && unreachable === null
  if (isAnswered && heard.isUnreachable) queue.restartWaits()
  const isSettling = isAnswered && queue.isAwaiting()
  if (isSettling) {
    await queue.settle(view, read.lastPress, read.envelope.agent, clock.timer)
    if (pressesOf(entry) !== presses) hooks.heardOfPress?.()
    if (!isNewest()) return
  }
  if (entry.summarized !== stored.revision || entry.isPressedSince || isSettling || isRetelling) {
    const isSummarized = await inStep(() => {
      summarize(entry, Date.now())
      if (isSettling || isRetelling) hooks.settled?.(sessionKey, entry.homeKey)
    })
    if (!isSummarized) return
  }
  entry.tries.finished()
  const marks = marksOf(entry)
  const isChanged =
    isRetelling || marks !== heard.marks || pressesOf(entry) !== presses || !isSameSummary(entry.summary, summary)
  entry.heard = { ...entry.heard, marks }
  if (pressesOf(entry) !== presses) hooks.heardOfPress?.()
  if (isChanged) hooks.changed?.()
}
