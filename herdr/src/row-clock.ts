import { shortAgo } from '../../core/view/rows'

type Shown = string | number | boolean | null

/**
 * The clock a draw of a list's rows reads. `of` notes what each read gave, so a later draw can tell whether the clock
 * would now change a row. A draw that takes the time itself from `now` can't tell, so its rows are built again.
 */
export class RowClock {
  private readonly reads: { read: (now: number) => Shown; shown: Shown }[] = []
  private isTimeTaken = false

  constructor(private readonly drawnAt: number) {}

  of<T extends Shown>(read: (now: number) => T): T {
    const shown = read(this.drawnAt)
    this.reads.push({ read, shown })
    return shown
  }

  /** How long ago `at` was, as a row reads it, or null for a row whose time is not known. */
  ageOf(at: number): string | null {
    return at > 0 ? this.of(now => shortAgo(Math.max(0, now - at))) : null
  }

  now(): number {
    this.isTimeTaken = true
    return this.drawnAt
  }

  /** Whether every read gives at `now` what it gave in the draw. */
  readsSameAt(now: number): boolean {
    return !this.isTimeTaken && this.reads.every(({ read, shown }) => read(now) === shown)
  }
}
