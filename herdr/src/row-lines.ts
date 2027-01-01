import type { LastPress } from '../../core/remote/herdr-read'
import { noteText } from '../../core/view/press-reducer'
import { mayStillBeTaken } from '../../core/view/ui-controller-sent-reply'
import { responseLabel } from '../../core/view/rows'
import type { RecoveredReply } from './typed-files'
import { tintStepsAfter } from '../../core/view/arrivals'
import { messageEndsAt, messageWakeAt } from '../../core/view/message-ends'
import type { ListInput } from '../../core/view/timing'
import { isDoneResult } from '../../core/view/feedback'
import type { RowPress } from '../../core/domain/presses'
import { isSamePart } from '../../core/view/draft-parts'
import type { PrPress } from '../../core/view/pr-press'
import { pressRowId } from '../../core/view/pr-press'
import type { SessionView } from '../../core/view/session-view'
import { namedPart, partOf } from './sent-words'
import { besideUnsent, isFailedOpen, isOpenLine, lineOfKind, neverStartedLine, refusedLine, type RowLine } from './out'
import type { PressKind } from '../../types'

/** Whether `line` says that a message was not sent. */
const isMessageUnsent = (line: RowLine): boolean => line.source.is === 'notSent' && !line.isOpen

/** The lines ended presses leave on their rows, by row id. `all` is a new record each time one changes. */
export class RowLines {
  all: Readonly<Record<string, RowLine>> = {}
  /** Since when each line of opens the look ran with no host to tell shows on its row, which it leaves by `messageEndsAt`. */
  private readonly shownAtOf = new Map<RowLine, number>()

  private readonly restored = new Map<string, { reply: RecoveredReply; line: RowLine }>()

  syncRestored(view: SessionView, waiting: ReadonlyMap<string, RecoveredReply>, last: LastPress | null, now: number) {
    for (const [id, prior] of this.restored) {
      if (waiting.get(id) === prior.reply) continue
      this.restored.delete(id)
      if (this.all[id] !== prior.line) continue
      if (last && last.id === prior.reply.requestId && last.outcome !== 'applied') {
        const line = refusedLine(last.outcome === 'refused' ? last.why : noteText())
        this.set(id, { ...line, isEarlierReply: true })
      } else this.clear(id)
    }
    for (const [id, reply] of waiting) {
      if (this.restored.has(id)) continue
      const label = responseLabel('unconfirmed', namedPart(view, id, reply).text)
      const line: RowLine = {
        text: label,
        tone: 'muted',
        isEarlierReply: true,
        ...(reply.points ? {} : { pendingReply: reply.text }),
        source: { is: 'unconfirmed', label, at: now },
      }
      this.restored.set(id, { reply, line })
      if (!this.all[id]) this.set(id, line)
    }
  }

  /** Whether `press` sends again what a restored reply that a host may still take carries. */
  isRepeated(press: RowPress | PrPress, now: number) {
    const prior = this.restored.get(pressRowId(press))?.reply
    const part = partOf(press)
    return prior !== undefined && part !== null && mayStillBeTaken(prior, now) && isSamePart(prior, part)
  }

  clear(rowId: string): void {
    if (this.all[rowId] === undefined) return
    const { [rowId]: _removed, ...others } = this.all
    this.all = others
  }

  /** Clears row `rowId` for a new press of kind `kind`. An open leaves the message that was not sent before it. */
  pressed(rowId: string, kind: PressKind | null): void {
    const was = this.all[rowId]
    const last = was?.above ?? was
    if (kind === 'local' && last && isMessageUnsent(last))
      this.all = { ...this.all, [rowId]: { ...last, isKept: true } }
    else this.clear(rowId)
  }

  /**
   * Draws `line`, of a press of kind `kind`, on row `rowId`, or none. It leaves a message that was not sent before an
   * open, also one that did not go out, and what the row says of a reply or a Merge that was not sent.
   */
  set(rowId: string, line: RowLine | null, kind: PressKind | null = null): void {
    const was = this.all[rowId]
    const isKept = was?.isKept || (kind === 'local' && was !== undefined && isMessageUnsent(was))
    const kept = was?.above ?? (isKept ? was : undefined)
    const now = line && lineOfKind(line, kind)
    if (kept && now === null) this.all = { ...this.all, [rowId]: kept }
    else if (kept && now && isOpenLine(now)) this.all = { ...this.all, [rowId]: { ...now, above: kept } }
    else {
      const next = was?.unsent === undefined ? now : besideUnsent(now, { ...was, text: was.unsent })
      if (next === null) this.clear(rowId)
      else this.all = { ...this.all, [rowId]: next }
    }
  }

  /** An open of row `rowId` worked on another page, so the line of one that failed here goes. */
  openWorked(rowId: string): void {
    const line = this.all[rowId]
    if (line && isFailedOpen(line)) this.set(rowId, null)
  }

  /** Draws the line of `press`, which Herdr stopped before any of it ran, over `before`, the lines at its end. */
  unstarted(press: RowPress | PrPress, before: Readonly<Record<string, RowLine>>, isMadeAgain: boolean): void {
    const rowId = pressRowId(press)
    const line = neverStartedLine(press)
    if (isMadeAgain) this.all = before
    else if (line.unsent) this.all = { ...before, [rowId]: besideUnsent(before[rowId] ?? null, line) }
  }

  /** Times the opens' line that row `rowId` shows from `at`, `line`, so it leaves the row if it still shows it then. */
  fadeFrom(rowId: string, line: RowLine, at: number): void {
    const shown = this.all[rowId]
    if (shown?.source === line.source) this.shownAtOf.set(shown, at)
  }

  /** When the next line that `fadeFrom` timed leaves its row, or null when none has a time to wait for. */
  nextFadeAt(listInput: ListInput | null, now: number): number | null {
    if (this.shownAtOf.size === 0) return null
    const ends = Object.values(this.all).flatMap(line => {
      const at = this.shownAtOf.get(line)
      if (at === undefined) return []
      const isOver = messageEndsAt(at, listInput, now) === null
      return isOver ? [now] : (messageWakeAt(at, listInput, now) ?? [])
    })

    return ends.length > 0 ? Math.min(...ends) : null
  }

  /** When the tint of a line that `fadeFrom` timed next takes a step, or null when none fades. No read records its result. */
  nextTintStepAt(now: number): number | null {
    if (this.shownAtOf.size === 0) return null
    const steps = Object.values(this.all).flatMap(line =>
      this.shownAtOf.has(line) && line.source.is === 'local' && isDoneResult(line.source)
        ? tintStepsAfter(line.source.result.at, now)
        : [],
    )
    return steps.length ? Math.min(...steps) : null
  }

  /** Takes away each line whose time ended by `now`. */
  fade(listInput: ListInput | null, now: number): void {
    if (this.shownAtOf.size === 0) return
    for (const [rowId, line] of Object.entries(this.all)) {
      const at = this.shownAtOf.get(line)
      if (at !== undefined && messageEndsAt(at, listInput, now) === null) this.set(rowId, null)
    }
    const shown = new Set(Object.values(this.all))
    for (const line of this.shownAtOf.keys()) if (!shown.has(line)) this.shownAtOf.delete(line)
  }
}
