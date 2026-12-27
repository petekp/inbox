import type { ReadClock } from './place'

/**
 * Runs `work` in a call of its own from Herdr, so it has the whole 500 ms Herdr gives a call. Gives its result, or null
 * when Herdr cut it off, which ends `work` with no error and skips its `finally`. Every script shares one thread and
 * `work` has no waits, so work that has started and not ended by a later call was cut off. It throws what `work` throws.
 */
export async function ownStep<T>(work: () => T, clock: Pick<ReadClock, 'sleep'>): Promise<{ value: T } | null> {
  const step: { hasStarted: boolean; end: { value: T } | { error: unknown } | null } = { hasStarted: false, end: null }
  const run = async () => {
    try {
      await clock.sleep(0)
      step.hasStarted = true
      step.end = { value: work() }
    } catch (error) {
      step.end = { error }
    }
  }
  void run()
  do await clock.sleep(0)
  while (!step.hasStarted && step.end === null)
  const { end } = step
  if (end !== null && 'error' in end) throw end.error
  return end
}

/** The first wait is under the 3 seconds between two refreshes, so the next refresh tries again. */
const FIRST_WAIT_MS = 2_000
const LONGEST_WAIT_MS = 60_000
/** Changed work may take less time than the work before it, so it waits less. */
const LONGEST_WAIT_AFTER_CHANGE_MS = 10_000

/**
 * When work Herdr cut off may be tried again. Each try can hold up the whole app for 500 ms, so the wait doubles with
 * each cut in a row. `Work` names what the work was on.
 */
export class CutTries<Work> {
  private cut: { work: Work; count: number; at: number } | null = null
  private generation = 0

  /** Whether Herdr cut off the last try. */
  get isCut(): boolean {
    return this.cut !== null
  }

  isDue(work: Work, now: number): boolean {
    return now >= this.dueAt(work)
  }

  dueAt(work: Work): number {
    if (this.cut === null) return -Infinity
    const longest = work === this.cut.work ? LONGEST_WAIT_MS : LONGEST_WAIT_AFTER_CHANGE_MS
    return this.cut.at + Math.min(longest, FIRST_WAIT_MS * 2 ** (this.cut.count - 1))
  }

  /** Panes can start the same read together. Count one interruption, and ignore a late one after a successful read. */
  onCutIfDue(work: Work, now: number): ((at: number) => void) | null {
    if (!this.isDue(work, now)) return null
    const started = this.generation
    return at => {
      if (started === this.generation) this.cutOff(work, at)
    }
  }

  cutOff(work: Work, now: number): void {
    this.generation++
    this.cut = { work, count: (this.cut?.count ?? 0) + 1, at: now }
  }

  finished(): void {
    this.generation++
    this.cut = null
  }
}
