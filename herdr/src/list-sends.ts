import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import type { PressOutcome } from '../../core/remote/session-provider'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { LocalResult, PressKind } from '../../types'
import type { ListHost, PressTerms } from './list-host'
import { neverStartedLine, notAppliedText } from './out'
import { PressStart, type UnstartedEnd } from './press-start'
import type { ScopeContext } from './scope-context'
import type { SentReplies } from './sent-replies'

/** What a list keeps of the presses made on its rows. */
type PressResults = {
  readonly pressErrors: Map<string, string>
  readonly localResults: Map<string, LocalResult>
  readonly sentReplies: SentReplies
}

/** Starts the tasks that run and send the presses made on a list's rows, and shows on a row why its press failed. */
export class ListSends {
  constructor(
    private readonly host: ListHost,
    private readonly list: PressResults,
  ) {}

  /** Shows on row `blockId` why its press was not applied. */
  refused(blockId: string, reason: string): void {
    this.list.pressErrors.set(blockId, reason)
    this.host.onRefused(blockId, reason)
  }

  /** Herdr may refuse a task after a click has returned. The later refusal must also take back the optimistic change. */
  startPress(
    errorKey: string,
    cx: ScopeContext,
    body: (cx: ScopeContext) => Promise<void>,
    refusedLater = (reason: string) => {
      this.list.localResults.delete(errorKey)
      this.refused(errorKey, reason)
    },
  ): boolean {
    this.list.pressErrors.delete(errorKey)
    this.list.localResults.delete(errorKey)
    let isStarted = true
    cx.startTask(body, (why, later) => {
      const reason = notAppliedText(why).text
      if (later) refusedLater(reason)
      else this.refused(errorKey, reason)
      isStarted = false
      ;(later ?? cx).notify()
    })

    return isStarted
  }

  /**
   * Starts the task that sends the press of `sent` to its session, as `startPress` does. A press Herdr stopped before
   * it went out ends as not sent, with the reason on the row.
   */
  startSending(
    errorKey: string,
    cx: ScopeContext,
    sent: { sessionKey: SessionKey; press: RowPress | PrPress; kind?: PressKind; uiPressId: number },
    run: {
      terms: PressTerms
      onSent?: () => void
      settle: (outcome: PressOutcome, cx: ScopeContext) => Promise<void>
    },
    refusedLater = (reason: string) => this.refused(errorKey, reason),
  ): boolean {
    const { sessionKey, press, kind = null, uiPressId } = sent
    const entry = this.host.provider.entryOf(sessionKey)
    const drawn = run.terms.preconditions.find(c => c.kind === 'row-version' && c.row === pressRowId(press))
    entry?.keepAsked(press, kind, drawn?.kind === 'row-version' ? drawn.version : undefined)
    const queue = entry?.queue
    const checked = (later: ScopeContext, end: UnstartedEnd) => {
      if (end !== 'went-out') queue?.forget('scoped', uiPressId)
      if (end !== 'not-sent') return this.list.sentReplies.stopWaiting(uiPressId)
      const { text, unsent } = neverStartedLine(press)
      const laterError = this.list.pressErrors.get(errorKey)
      refusedLater(text)
      const isInQueueLine = unsent !== undefined && queue !== undefined
      if (isInQueueLine) {
        if (laterError === undefined) this.list.pressErrors.delete(errorKey)
        else this.list.pressErrors.set(errorKey, laterError)
      }
      later.notify()
    }
    const start = new PressStart({ queue, sender: 'scoped', uiPressId, press, kind }, cx, checked)
    const send = async (runCx: ScopeContext) => {
      if (start.isOver) return
      const onSent = () => {
        run.onSent?.()
        runCx.notify()
        return this.host.saveTyped(sessionKey, runCx)
      }
      const sending = { ...run.terms, uiPressId, now: Date.now(), onSent, onTaken: start.taken }
      await run.settle(await this.host.provider.apply(sessionKey, press, sending), runCx)
    }

    const isStarted = this.startPress(errorKey, cx, send, reason => {
      start.taken()
      refusedLater(reason)
    })
    if (!isStarted) start.taken()

    return isStarted
  }
}
