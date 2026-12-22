import type { ReadSession } from '../../core/remote/herdr-read'
import type { PlaceRead, ReadClock, Unsupported } from './place'

/** Since when the look could not reach the machine of the session it shows, and why. */
export type Unreachable = { machine: string; since: number; why: string }

/** The last read the look holds: the session's file as read, or why the look cannot read it where it is. */
export type HeldRead = ReadSession | Unsupported

/** What the look holds of its session: the last file it read, and whether its machine answers now. */
export type Held = { read: HeldRead | null; unreachable: Unreachable | null }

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
 * How long a read may hold its session before the next read asked for starts anyway. Herdr stops a task whose step runs
 * past 500 ms and skips its `finally`, so a stopped read never releases its session. A read overtaken while it still
 * runs has its result dropped.
 */
export const READ_LEASE_MS = 60_000

/**
 * Waits for `work` for at most `ms`, and gives whether it ended in that time. Work in a task Herdr stopped never ends,
 * so a wait on another task's work needs this bound.
 */
export function endsWithin(work: Promise<unknown>, ms: number, timer: ReadClock['timer']): Promise<boolean> {
  return new Promise(resolve => {
    const bound = timer.after(ms, () => resolve(false))
    const ended = () => {
      bound.cancel()
      resolve(true)
    }
    work.then(ended, ended)
  })
}

/**
 * Waits for `work` for at most `ms`, and gives its result, or null when it did not end in that time or failed. Work in
 * a task Herdr stopped never ends, so a wait on another task's work needs this bound.
 */
export async function resultWithin<T>(
  work: Promise<T>,
  ms: number,
  timer: ReadClock['timer'],
): Promise<{ value: T } | null> {
  let result: { value: T } | null = null
  const hasEnded = await endsWithin(
    work.then(value => {
      result = { value }
    }),
    ms,
    timer,
  )
  return hasEnded ? result : null
}

/** What a read starts its task with. */
export type ReadContext<C> = { spawn(body: (cx: C) => Promise<void>): unknown }

/** One read's hold on its session, which `ReadGate.ask` gives. */
export type ReadLease = { readonly key: string; since: number; pendingCheck: boolean | null }

/**
 * Runs one read at a time for each session. Work that is not a read of a session, such as a check that must not
 * overlap itself, takes its own key. A read asked for while one runs waits for it, and the reads that wait
 * merge into one, which is a check only when each of them was. A read that has held its session for its lease
 * loses it to the next read asked for.
 */
export class ReadGate {
  private readonly running = new Map<string, ReadLease>()

  /** `leaseMs` is how long a read may hold its session, for work that a stopped task should block for less than `READ_LEASE_MS`. */
  constructor(private readonly leaseMs = READ_LEASE_MS) {}

  /** Reads in a task of `cx`. When Herdr refuses the task, no read starts and the next one asked for does. */
  run<C>(
    key: string,
    isCheck: boolean,
    cx: ReadContext<C>,
    read: (cx: C, check: boolean, lease: ReadLease) => Promise<void>,
  ): void {
    const lease = this.ask(key, isCheck, Date.now())
    if (lease === null) return
    try {
      cx.spawn(async runCx => {
        await this.readAll(lease, isCheck, check => read(runCx, check, lease))
      })
    } catch {
      this.release(lease)
    }
  }

  /** Reads in the caller's own task, or leaves the read to the one running. */
  async runHere(
    key: string,
    isCheck: boolean,
    read: (check: boolean, lease: ReadLease) => Promise<void>,
  ): Promise<void> {
    const lease = this.ask(key, isCheck, Date.now())
    if (lease !== null) await this.readAll(lease, isCheck, check => read(check, lease))
  }

  /** Runs `read` under `lease`, then again for the reads that waited for it. */
  private async readAll(lease: ReadLease, isCheck: boolean, read: (check: boolean) => Promise<void>): Promise<void> {
    try {
      for (let check: boolean | null = isCheck; check !== null; check = this.next(lease, Date.now())) await read(check)
    } finally {
      this.release(lease)
    }
  }

  /** The lease of a read of `key` the caller starts now, or null when the read waits for the one running. */
  ask(key: string, isCheck: boolean, now: number): ReadLease | null {
    const held = this.running.get(key)
    if (held === undefined || now - held.since >= this.leaseMs) {
      const lease = { key, since: now, pendingCheck: held?.pendingCheck ?? null }
      this.running.set(key, lease)
      return lease
    }
    held.pendingCheck = isCheck && held.pendingCheck !== false
    return null
  }

  /** Whether `lease` still holds its session, so its read's result is the newest. */
  holds(lease: ReadLease): boolean {
    return this.running.get(lease.key) === lease
  }

  /**
   * Ends a read under `lease`, and gives whether the read that waits is a check, or null when none waits or a newer
   * read holds the session. The read that waits runs under the same lease, from `now`.
   */
  next(lease: ReadLease, now: number): boolean | null {
    if (!this.holds(lease)) return null
    const check = lease.pendingCheck
    if (check === null) this.running.delete(lease.key)
    else {
      lease.pendingCheck = null
      lease.since = now
    }
    return check
  }

  /** Restarts the lease's time from `now`, for work that runs for long and shows it still runs. */
  renew(lease: ReadLease, now: number): void {
    if (this.holds(lease)) lease.since = now
  }

  /** Ends every read under `lease`, as when one failed, so the next read asked for starts. */
  release(lease: ReadLease): void {
    if (this.holds(lease)) this.running.delete(lease.key)
  }
}
