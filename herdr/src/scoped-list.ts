import type { RowPress } from '../../core/domain/presses'
import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { PressOutcome } from '../../core/remote/session-provider'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { LocalResult } from '../../types'
import type { Button } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { isScopedFold, scopedFoldAll } from './fold-all'
import type { HerdrProvider } from './herdr-provider'
import { neverStartedLine, notAppliedText } from './out'
import { PressStart, type UnstartedEnd } from './press-start'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'
import type { HostActions, ScopeContext } from './scope-context'
import type { HomeKey } from './session-homes'
import { sessionInputs, withSessionsOf, type RowInputs, type TabRows } from './row-inputs'
import type { Sessions } from './scope'
import { NO_ROWS, rowsFor, type DrawnRows, type RowsDraw } from './scope-draw'
import { dropPassed, openHere } from './scoped-open-here'
import { SentReplies } from './sent-replies'
import { SettledViews } from './settled-views'

const providerHomeMismatch = (provider: HerdrProvider, key: SessionKey, home: HomeKey | undefined) =>
  provider.entryOf(key)?.homeKey !== home

type PressTerms = Omit<Parameters<HerdrProvider['apply']>[2], 'uiPressId' | 'now' | 'onSent' | 'onTaken'>

/** What the lists of several sessions share: the sessions, one count of press ids, and what the look does as a list changes. */
export type ListHost = {
  readonly provider: HerdrProvider
  readonly presses: { nextId: number }
  /** Reads every session once a press went out, and settles every list's sent replies. */
  readAfterPress(cx: ScopeContext): Promise<void>
  /** Saves what the person typed for session `key`, before a press of it goes out. */
  saveTyped(key: SessionKey, cx: ScopeContext): Promise<void>
  onField(isMove: boolean): void
  onMoved(isPress: boolean): void
  /** Tells the look why a press on row `blockId` was not applied. */
  onRefused(blockId: string, reason: string): void
}

/** All's list, or that of the other sessions' rows on one session's page: its selection, folds, open field and drafts, and the presses made on it. */
export class ScopedList {
  selectedKey: string | null = null
  readonly expandedFolds = new Set<string>()
  private shownOrder: ShownOrder = []
  isOpening = true
  readonly collapsedRows = new Set<string>()
  readonly optionsShown = new Set<string>()
  typing: string | null = null
  typingHint: string | null = null
  readonly drafts = new Map<string, string>()
  readonly pressErrors = new Map<string, string>()
  /** How the opens the look ran itself went, by row, from "Opening x…" to "✓ Opened x" or why one could not run. */
  readonly localResults = new Map<string, LocalResult>()
  readonly sentReplies = new SentReplies()
  readonly settled = new SettledViews()
  private readonly resumeAll = new ResumeAll()
  drawn: DrawnRows = NO_ROWS
  /** The rows last worked out, even when Herdr cut off the rest of that step, or null once the pane went to another page. */
  private lastRows: RowsDraw | null = null
  /** The selection and field the last rows were worked out with. A move since then keeps its own. */
  private workedOutWith: { selectedKey: string | null; typing: string | null } = { selectedKey: null, typing: null }
  private moves = 0

  constructor(private readonly host: ListHost) {}

  /** Closes the open field, and the next session's row, as the pane goes to another page. The draft stays. */
  leave(): void {
    const { rowIds, nextByTab } = this.drawn
    const { needsYou, findings } = nextByTab
    if ([needsYou?.id, findings?.id].includes(this.selectedKey ?? '')) this.selectedKey = null
    this.lastRows = null
    this.drawn = { ...NO_ROWS, rowIds, nextByTab }
    this.typing = null
    this.typingHint = null
    this.moves += 1
  }

  /** Gives the cursor and the open field to the page the rows are drawn on, as the person moves there. */
  yieldCursor(): void {
    this.selectedKey = null
    this.typing = null
    this.typingHint = null
    this.moves += 1
  }

  /** Lets go of the sessions the rows were built from, while nobody can see the pane. The next draw builds them again. */
  rest(): void {
    this.lastRows = null
  }

  useList(): void {
    this.sentReplies.useList()
    this.settled.use(Date.now())
  }

  private moved(isPress = false): void {
    this.moves += 1
    this.settled.use(Date.now())
    this.host.onMoved(isPress)
  }

  private clearTyping(): void {
    if (this.typing === null) return
    this.typing = null
    this.typingHint = null
    this.host.onField(false)
  }

  openField(blockId: string, hint: string, cx: ScopeContext): void {
    const { provider } = this.host
    this.sentReplies.clearWaiting(blockId, this.drafts, key => provider.entryOf(key))
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    this.typing = blockId
    this.typingHint = hint
    this.moved()
    this.host.onField(true)
    cx.notify()
  }

  editDraft(blockId: string, text: string, cx?: ScopeContext): void {
    const prev = this.drafts.get(blockId) ?? ''
    this.sentReplies.editDraft(blockId, prev, text, this.host.provider)
    if (text === '') this.drafts.delete(blockId)
    else this.drafts.set(blockId, text)
    const target = this.drawn.replyTargets.get(blockId)
    const key = target?.sessionKey
    const home = key && this.drawn.homes.get(key)
    if (key && home) this.sentReplies.rememberHome(blockId, key, home)
    const queue = key && this.host.provider.entryOf(key)?.queue
    const sendChanged = target && queue && queue.sendStateChanged(target.rowId, prev, text)
    if (sendChanged || !prev.trim() !== !text.trim()) cx?.notify()
  }

  closeField(isDiscard: boolean, cx: ScopeContext): void {
    if (this.typing === null) return
    if (isDiscard) this.drafts.delete(this.typing)
    this.clearTyping()
    this.moved()
    this.settleReplies()
    cx.notify()
  }

  private homeOf(rows: DrawnRows, key: SessionKey | undefined, row: string, cx: ScopeContext) {
    const home = key && rows.homes.get(key)
    if (key && home && !providerHomeMismatch(this.host.provider, key, home)) return home
    this.refused(row, 'Not sent: this session is no longer open.')
    cx.notify()
    return null
  }

  sendDraft(blockId: string, cx: ScopeContext, rows = this.drawn): void {
    const trimmed = (this.drafts.get(blockId) ?? '').trim()
    if (trimmed.length === 0) return
    const target = rows.replyTargets.get(blockId)
    const homeKey = this.homeOf(rows, target?.sessionKey, blockId, cx)
    if (!target || !homeKey) {
      this.clearTyping()
      return
    }
    const entry = this.host.provider.entryOf(target.sessionKey)
    if (entry?.queue.pendingReply(target.rowId, trimmed)) return cx.notify()
    const uiPressId = this.host.presses.nextId++
    const hint = this.typingHint
    const { sessionKey, rowId, preconditions, label } = target
    const press: RowPress = { action: 'type', id: rowId, text: trimmed }
    const terms = { homeKey, preconditions, label, keepsOutcome: true }
    const settle = async (outcome: PressOutcome, runCx: ScopeContext) => {
      this.sentReplies.sendEnded(uiPressId, outcome.is === 'not-taken' ? outcome.reason : null)
      if (outcome.is === 'not-taken') this.host.onRefused(blockId, outcome.reason)
      if (outcome.is === 'unknown') this.refused(blockId, outcome.reason)
      if (this.settleReplies()) runCx.notify()
      await this.host.readAfterPress(runCx)
    }
    this.moved(true)
    const view = entry?.view
    this.sentReplies.add({ blockId, sessionKey, rowId, uiPressId, text: trimmed, hint, moves: this.moves }, view)
    const sending = { sessionKey, press, uiPressId }
    const isStarted = this.startSending(blockId, cx, sending, { terms, settle }, reason => {
      this.sentReplies.sendEnded(uiPressId, reason)
      this.host.onRefused(blockId, reason)
      this.settleReplies()
    })
    if (!isStarted) return this.sentReplies.drop(uiPressId)
    this.typing = null
    this.typingHint = null
    this.host.onField(false)
    cx.notify()
  }

  private refused(blockId: string, reason: string): void {
    this.pressErrors.set(blockId, reason)
    this.host.onRefused(blockId, reason)
  }

  /** Herdr may refuse a task after a click has returned. The later refusal must also take back the optimistic change. */
  private startPress(
    errorKey: string,
    cx: ScopeContext,
    body: (cx: ScopeContext) => Promise<void>,
    refusedLater = (reason: string) => {
      this.localResults.delete(errorKey)
      this.refused(errorKey, reason)
    },
  ): boolean {
    this.pressErrors.delete(errorKey)
    this.localResults.delete(errorKey)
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
  private startSending(
    errorKey: string,
    cx: ScopeContext,
    sent: { sessionKey: SessionKey; press: RowPress | PrPress; uiPressId: number },
    run: {
      terms: PressTerms
      onSent?: () => void
      settle: (outcome: PressOutcome, cx: ScopeContext) => Promise<void>
    },
    refusedLater = (reason: string) => this.refused(errorKey, reason),
  ): boolean {
    const { sessionKey, press, uiPressId } = sent
    const queue = this.host.provider.entryOf(sessionKey)?.queue
    const checked = (later: ScopeContext, end: UnstartedEnd) => {
      if (end !== 'went-out') queue?.forget('scoped', uiPressId)
      if (end !== 'not-sent') return this.sentReplies.stopWaiting(uiPressId)
      const { text, unsent } = neverStartedLine(press)
      const laterError = this.pressErrors.get(errorKey)
      refusedLater(text)
      const isInQueueLine = unsent !== undefined && queue !== undefined
      if (isInQueueLine) {
        if (laterError === undefined) this.pressErrors.delete(errorKey)
        else this.pressErrors.set(errorKey, laterError)
      }
      later.notify()
    }
    const start = new PressStart({ queue, sender: 'scoped', uiPressId, press }, cx, checked)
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

  private toggleFold(id: string, cx: ScopeContext): void {
    if (this.expandedFolds.has(id)) this.expandedFolds.delete(id)
    else this.expandedFolds.add(id)
    this.moved()
    cx.notify()
  }

  toggleAllFolds(cx: ScopeContext, isOpening: boolean | null = null): void {
    scopedFoldAll(this.expandedFolds, this.drawn.foldIds, isOpening)
    this.moved()
    cx.notify()
  }

  toggleCollapse(blockId: string, cx: ScopeContext): void {
    if (isScopedFold(blockId)) {
      this.toggleFold(blockId, cx)
      return
    }
    this.clearTyping()
    if (this.collapsedRows.has(blockId)) {
      this.collapsedRows.delete(blockId)
      this.selectedKey = blockId
    } else if (this.selectedKey === blockId) {
      this.collapsedRows.add(blockId)
    } else {
      this.selectedKey = blockId
    }
    this.moved()
    cx.notify()
  }

  selectRow(blockId: string, cx: ScopeContext): void {
    if (this.typing !== blockId) this.clearTyping()
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    this.moved()
    cx.notify()
  }

  stepRow(ids: readonly string[], by: 1 | -1, cx: ScopeContext): void {
    if (ids.length === 0) return
    this.clearTyping()
    const idx = this.selectedKey ? ids.indexOf(this.selectedKey) : -1
    const nextIdx = idx === -1 ? (by === 1 ? 0 : ids.length - 1) : (idx + by + ids.length) % ids.length
    this.selectedKey = ids[nextIdx] ?? null
    this.moved()
    cx.notify()
  }

  /** Runs what a key does in a list. */
  apply(event: UiEvent, cx: ScopeContext): void {
    if (event.type === 'close-field') this.closeField(event.isDiscard, cx)
    else if (event.type === 'step') this.stepRow(event.ids, event.by, cx)
    else if (event.type === 'collapse') this.toggleCollapse(event.id, cx)
    else if (event.type === 'fold-all') this.toggleAllFolds(cx, event.isOpening)
  }

  /** Runs what `button` does, as `rows` showed it. By now other rows can have its id. */
  handleButton(button: Button, rows: DrawnRows, cx: ScopeContext, hostActions?: HostActions): void {
    const { does } = button
    if (does.is === 'view' && 'toggleFold' in does.change) {
      const id = does.change.toggleFold
      if (hostActions?.isAll) this.toggleAllFolds(cx, !this.expandedFolds.has(id))
      else this.toggleFold(id, cx)
      return
    }
    if (does.is === 'view' && 'showOptions' in does.change) {
      this.optionsShown.add(does.change.showOptions)
      this.moved()
      cx.notify()
      return
    }
    if (button.id === RESUME_ALL_ID) {
      this.moved(true)
      const { provider, presses } = this.host
      this.resumeAll.send(
        rows.resume.offered,
        rows.homes,
        provider,
        this.pressErrors,
        () => presses.nextId++,
        (runCx: ScopeContext) => this.host.readAfterPress(runCx),
        cx,
      )
      return
    }
    if (does.is === 'type') {
      const key = rows.replyTargets.get(does.rowId)?.sessionKey
      if (this.homeOf(rows, key, does.rowId, cx)) this.openField(does.rowId, does.hint, cx)
      return
    }
    if (does.is === 'send') return this.sendDraft(does.rowId, cx, rows)
    if (does.is === 'leave') return this.closeField(does.isDiscard, cx)
    const target = rows.actions.get(button.id)
    if (target) this.pressTarget(target, rows, cx, hostActions)
  }

  pressTarget(target: ScopedActionTarget, rows: DrawnRows, cx: ScopeContext, hostActions?: HostActions): void {
    const { provider, presses } = this.host
    const { press } = target
    const errorKey = press ? `scoped:${target.sessionKey}/${pressRowId(press)}` : target.id
    const homeKey = this.homeOf(rows, target.sessionKey, errorKey, cx)
    if (!homeKey) return
    this.moved(true)
    if (target.focusTerminal) {
      hostActions?.focusTerminal?.(target.focusTerminal)
      cx.notify()
      return
    }
    if (!press) return
    if (target.opens) {
      const entry = provider.entryOf(target.sessionKey)
      const { opens } = target
      const hereIo = hostActions?.hereIo
      if (!hereIo) return
      const ioOf = (runCx: ScopeContext) =>
        hereIo(entry?.readable?.projectFolder ?? null, entry?.machine ?? null, runCx)
      const start = (body: (runCx: ScopeContext) => Promise<void>) => this.startPress(errorKey, cx, body)
      if (openHere(this.localResults, errorKey, press, opens, { entry, cx, ioOf, start })) cx.notify()
      return
    }
    const uiPressId = presses.nextId++
    const { sessionKey, preconditions, label } = target
    const terms = { homeKey, preconditions, label, holds: this.settled.holdsFor(press, Date.now()) }
    const onSent = () => {
      if (press.action !== 'undo' || providerHomeMismatch(provider, sessionKey, homeKey)) return
      this.sentReplies.rememberHome(errorKey, sessionKey, homeKey)
      this.reopen(errorKey, target.heldReply)
    }
    const settle = async (outcome: PressOutcome, runCx: ScopeContext) => {
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') this.refused(errorKey, outcome.reason)
      await this.host.readAfterPress(runCx)
    }
    const sending = { sessionKey, press, uiPressId }
    const isStarted = this.startSending(errorKey, cx, sending, { terms, onSent, settle })
    if (isStarted) cx.notify()
  }

  /** Opens the row an Undo brought back, unless a field is open. */
  private reopen(blockId: string, heldReply: ScopedActionTarget['heldReply']): void {
    this.settled.bringBack(blockId)
    if (heldReply && !this.drafts.get(blockId)?.trim()) this.drafts.set(blockId, heldReply.text)
    if (this.typing !== null) return
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    if (!heldReply) return
    this.typing = blockId
    this.typingHint = heldReply.hint
    this.host.onField(true)
  }

  /** Settles the sent replies and reopens the field of one that came back. Gives whether the look changed. */
  settleReplies(): boolean {
    this.sentReplies.dropStrayDrafts(this, this.host.provider)
    const { drafts, pressErrors, typing, moves } = this
    const { provider, presses } = this.host
    const now = { drafts, pressErrors, typing, moves, nextPressId: presses.nextId }
    const { back, isChanged } = this.sentReplies.settle(now, key => provider.entryOf(key))
    for (const { blockId, hint } of back) {
      this.collapsedRows.delete(blockId)
      this.selectedKey = blockId
      this.typing = blockId
      this.typingHint = hint
      this.host.onField(false)
    }
    return isChanged
  }

  /**
   * What the rows of `scope` are built from now, on the tab of a session's page. An open reply keeps the order,
   * whatever `isSortedAfresh` says.
   */
  inputsFor(sessions: Sessions, scope: Scope, at: TabRows, isSortedAfresh = false): RowInputs {
    const listed = sessionInputs(sessions, this.host.provider, this.settled)
    const { selectedKey, typing, collapsedRows, optionsShown, expandedFolds, shownOrder } = this
    const { pressErrors, localResults, drafts } = this
    dropPassed(localResults)
    return {
      scope,
      ...at,
      ...listed,
      selectedKey,
      typing,
      collapsedRows,
      optionsShown,
      expandedFolds,
      shownOrder,
      isOpening: this.isOpening || (isSortedAfresh && typing === null),
      pressErrors,
      localResults,
      drafts,
      resumeAll: this.resumeAll.drawInput(key => listed.sessions.get(key), pressErrors),
      lastRowIds: this.drawn.rowIds,
      lastNextByTab: this.drawn.nextByTab,
    }
  }

  /**
   * Works out the list's rows, with `isAfterCut` from the sessions the last try had, and with `isSortedAfresh` in the
   * order they have as the person comes to the list. Presses act on them once `drew` says they are in place.
   */
  draw(
    sessions: Sessions,
    scope: Scope,
    at: TabRows,
    now: number,
    isAfterCut: boolean,
    isSortedAfresh = false,
  ): RowsDraw {
    this.sentReplies.dropStrayDrafts(this, this.host.provider)
    const inputs = this.inputsFor(sessions, scope, at, isSortedAfresh)
    const last = this.lastRows?.read.inputs
    this.workedOutWith = { selectedKey: this.selectedKey, typing: this.typing }
    this.lastRows = rowsFor(this.lastRows, isAfterCut && last ? withSessionsOf(last, inputs) : inputs, now)

    return this.lastRows
  }

  /** Keeps what a finished draw showed. */
  drew(rows: RowsDraw): void {
    const { drawn } = rows
    const { selectedKey, typing } = this.workedOutWith
    this.drawn = drawn
    if (this.selectedKey === selectedKey) this.selectedKey = drawn.selectedKey
    if (this.typing === typing) this.typing = drawn.typing
    if (this.typing === null) this.typingHint = null
    this.shownOrder = drawn.shownOrder
    if (rows === this.lastRows) this.isOpening = false
    this.resumeAll.drew(drawn.resume)
  }
}
