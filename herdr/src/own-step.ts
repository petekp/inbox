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

/**
 * When work Herdr cut off may be tried again. Each try can hold up the whole app for 500 ms, so the wait doubles with
 * each cut in a row. `Work` names what the work was on, and other work is never made to wait.
 */
export class CutTries<Work> {
  private cut: { work: Work; count: number; until: number } | null = null

  isDue(work: Work, now: number): boolean {
    return this.cut === null || this.cut.work !== work || now >= this.cut.until
  }

  cutOff(work: Work, now: number): void {
    const count = this.cut?.work === work ? this.cut.count + 1 : 1
    this.cut = { work, count, until: now + Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (count - 1)) }
  }

  finished(): void {
    this.cut = null
  }
}
