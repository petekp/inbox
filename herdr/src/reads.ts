import type { ReadSession } from '../../core/remote/herdr-read'
import type { Place, PlaceRead, ReadClock } from './place'

/** Since when the look could not reach the machine of the session it shows, and why. */
export type Unreachable = { machine: string; since: number; why: string }

/** What the look holds of its session: the last file it read, and whether its machine answers now. */
export type Held = { read: ReadSession | null; unreachable: Unreachable | null }

/**
 * What the look holds after a read gave `got`, or null when nothing changes. A machine that stops answering keeps the
 * last file, which the look marks as old.
 */
export function heldAfter(held: Held, got: PlaceRead, machine: string | null, now: number): Held | null {
  const answered = held.unreachable === null ? null : { read: held.read, unreachable: null }
  if (got.is === 'unchanged') return answered
  if (got.is === 'unreachable')
    return { read: held.read, unreachable: held.unreachable ?? { machine: machine ?? '', since: now, why: got.why } }

  return { read: got, unreachable: null }
}

/**
 * Runs one read at a time for each session. A read asked for while one runs waits for it, and the reads that wait
 * merge into one, which is a check only when each of them was.
 */
export class ReadGate {
  private running = new Set<string>()
  private waiting = new Map<string, boolean>()

  /** Whether the caller starts a read of `sessionId` now. */
  ask(sessionId: string, isCheck: boolean): boolean {
    if (!this.running.has(sessionId)) {
      this.running.add(sessionId)
      return true
    }
    this.waiting.set(sessionId, isCheck && (this.waiting.get(sessionId) ?? true))
    return false
  }

  /** Ends a read of `sessionId`, and gives whether the read that waits is a check, or null when none waits. */
  next(sessionId: string): boolean | null {
    const isCheck = this.waiting.get(sessionId)
    this.waiting.delete(sessionId)
    if (isCheck === undefined) this.running.delete(sessionId)
    return isCheck ?? null
  }

  /** Ends every read of `sessionId`, as when one failed, so the next read asked for starts. */
  release(sessionId: string): void {
    this.running.delete(sessionId)
    this.waiting.delete(sessionId)
  }
}

/** What a read uses of the look. `took` gives the look what it holds after the read. */
type ReadingLook<C> = Held & {
  sessionId: string | null
  place: Place
  reads: ReadGate
  took(held: Held, cx: C): Promise<void>
}

type ReadContext<C> = { spawn(body: (cx: C) => Promise<void>): unknown }

/**
 * Reads `sessionId` through the look's place, then the reads that waited for it, and gives the look each result it
 * keeps. A result for a session or place the look has left since is dropped. When Herdr refuses the task, which it does
 * at its limit of host tasks, no read starts and the next one asked for does.
 */
export function loadSession<C extends ReadClock>(
  look: ReadingLook<C>,
  sessionId: string,
  cx: ReadContext<C>,
  isCheck: boolean,
): void {
  if (!look.reads.ask(sessionId, isCheck)) return
  try {
    cx.spawn(async cx => {
      try {
        for (let check: boolean | null = isCheck; check !== null; check = look.reads.next(sessionId)) {
          const place = look.place
          const got = await place.read(sessionId, cx, check)
          const isShown = look.sessionId === sessionId && look.place === place
          const held = isShown ? heldAfter(look, got, place.machine, Date.now()) : null
          if (held !== null) await look.took(held, cx)
        }
      } finally {
        look.reads.release(sessionId)
      }
    })
  } catch {
    look.reads.release(sessionId)
  }
}
