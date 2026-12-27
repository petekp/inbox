import { tintStepsAfter } from '../../core/view/arrivals'
import { isDoneResult } from '../../core/view/feedback'
import { besideUnsent, type RowLine } from './out'

/** The lines ended presses leave on their rows, by row id. `all` is a new record each time one changes. */
export class RowLines {
  all: Readonly<Record<string, RowLine>> = {}
  /** When each line of opens the look ran with no host to tell leaves its row. */
  private readonly fadesAtOf = new Map<RowLine, number>()

  clear(rowId: string): void {
    if (this.all[rowId] === undefined) return
    const { [rowId]: _removed, ...others } = this.all
    this.all = others
  }

  /** Draws `line` on row `rowId`, or none, and leaves what the row says of a reply or a Merge that was not sent. */
  set(rowId: string, line: RowLine | null): void {
    const was = this.all[rowId]
    const now = was?.unsent === undefined ? line : besideUnsent(line, { ...was, text: was.unsent })
    if (now === null) this.clear(rowId)
    else this.all = { ...this.all, [rowId]: now }
  }

  /** Takes `line` away at `at`, if its row still shows it then. */
  fadeAt(line: RowLine, at: number): void {
    this.fadesAtOf.set(line, at)
  }

  /** When the next line that `fadeAt` timed leaves its row, or null when none waits. */
  nextFadeAt(): number | null {
    if (this.fadesAtOf.size === 0) return null
    let next: number | null = null
    for (const line of Object.values(this.all)) {
      const at = this.fadesAtOf.get(line)
      if (at !== undefined && (next === null || at < next)) next = at
    }

    return next
  }

  /** When the tint of a line that `fadeAt` timed next takes a step, or null when none fades. No read records its result. */
  nextTintStepAt(now: number): number | null {
    if (this.fadesAtOf.size === 0) return null
    const steps = Object.values(this.all).flatMap(line =>
      this.fadesAtOf.has(line) && line.source.is === 'local' && isDoneResult(line.source)
        ? tintStepsAfter(line.source.result.at, now)
        : [],
    )
    return steps.length ? Math.min(...steps) : null
  }

  /** Takes away each line whose time ended by `now`. */
  fade(now: number): void {
    if (this.fadesAtOf.size === 0) return
    for (const [rowId, line] of Object.entries(this.all))
      if ((this.fadesAtOf.get(line) ?? Infinity) <= now) this.set(rowId, null)
    const shown = new Set(Object.values(this.all))
    for (const line of this.fadesAtOf.keys()) if (!shown.has(line)) this.fadesAtOf.delete(line)
  }
}
