import type { TypedWords } from '../../types'
import { typedFate } from '../../core/view/typed-words'
import { isReplySaved, mayStillBeTaken } from '../../core/view/ui-controller-sent-reply'
import { responseLabel } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { tintStepsAfter } from '../../core/view/arrivals'
import { isDoneResult } from '../../core/view/feedback'
import { besideUnsent, type RowLine } from './out'

/** The lines ended presses leave on their rows, by row id. `all` is a new record each time one changes. */
export class RowLines {
  all: Readonly<Record<string, RowLine>> = {}
  /** When each line of opens the look ran with no host to tell leaves its row. */
  private readonly fadesAtOf = new Map<RowLine, number>()

  private readonly restored = new Map<string, { text: string; waitsUntil: number; line: RowLine }>()

  syncRestored(words: TypedWords | null, view: SessionView, now: number) {
    if (words === null && this.restored.size === 0) return
    const pending = (row: string) => {
      const sent = words?.sent[row]
      const text = words?.drafts[row]?.text.trim()
      if (!text || !sent?.waitsUntil || !mayStillBeTaken(sent, now)) return null
      if (isReplySaved({ text, atBefore: sent.atBefore }, view.lastActions[row])) return null
      if (typedFate(words, row, view.lastActions, true) !== 'wait') return null

      return { text, waitsUntil: sent.waitsUntil }
    }
    for (const [row, prior] of this.restored) {
      const next = pending(row)
      if (next?.text === prior.text && next.waitsUntil === prior.waitsUntil) continue
      this.restored.delete(row)
      if (this.all[row] === prior.line) this.clear(row)
    }
    for (const row of Object.keys(words?.sent ?? {})) {
      if (this.restored.has(row)) continue
      const reply = pending(row)
      if (!reply) continue
      const label = responseLabel('unconfirmed', reply.text)
      const line: RowLine = { text: label, tone: 'muted', source: { is: 'unconfirmed', label, at: now } }
      this.restored.set(row, { ...reply, line })
      if (!this.all[row]) this.set(row, line)
    }
  }

  pendingReply(rowId: string, text: string, now: number): boolean {
    const prior = this.restored.get(rowId)
    return prior !== undefined && mayStillBeTaken(prior, now) && prior.text === text.trim()
  }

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
