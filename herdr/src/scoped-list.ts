import type { RowPress } from '../../core/domain/presses'
import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { PressOutcome } from '../../core/remote/session-provider'
import { pressRowId } from '../../core/view/pr-press'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { LocalResult } from '../../types'
import type { Button } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { scopedFoldAll } from './fold-all'
import { providerHomeMismatch, type ListHost } from './list-host'
import { ListSends } from './list-sends'
import { listUseOf } from './draw-project-list'
import type { PutAwayPress } from './put-away'
import { PutOffRows } from './put-off-rows'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'
import type { HostActions, ScopeContext } from './scope-context'
import { sessionInputs, withSessionsOf, type RowInputs, type TabRows } from './row-inputs'
import type { Sessions } from './scope'
import { NO_ROWS, rowsFor, type DrawnRows, type RowsDraw } from './scope-draw'
import { dropPassed, openHere, resultsInUse } from './scoped-open-here'
import { SentReplies } from './sent-replies'
import { SettledViews } from './settled-views'
import { NEW_ROWS_ID } from './still-all'
import { NO_STILL, StillList } from './still-list'

/** All's list, or that of the other sessions' rows on one session's page: its selection, folds, open field and drafts, and the presses made on it. */
export class ScopedList {
  selectedKey: string | null = null
  readonly expandedFolds = new Set<string>()
  private shownOrder: ShownOrder = []
  isOpening = true
  readonly collapsedRows = new Set<string>()
  private readonly putOff = new PutOffRows()
  readonly optionsShown = new Set<string>()
  typing: string | null = null
  typingHint: string | null = null
  readonly drafts = new Map<string, string>()
  readonly pressErrors = new Map<string, string>()
  /** How the opens the look ran itself went, by row, from "Opening x…" to "✓ Opened x" or why one could not run. */
  readonly localResults = new Map<string, LocalResult>()
  readonly sentReplies = new SentReplies()
  readonly settled = new SettledViews()
  private readonly sends: ListSends
  private readonly resumeAll = new ResumeAll()
  private readonly still = new StillList()
  drawn: DrawnRows = NO_ROWS
  /** The rows last worked out, even when Herdr cut off the rest of that step, or null once the pane went to another page. */
  private lastRows: RowsDraw | null = null
  /** The tab the last rows were worked out for. */
  private lastAt: TabRows | null = null
  /** The selection and field the last rows were worked out with. A move since then keeps its own. */
  private workedOutWith: { selectedKey: string | null; typing: string | null } = { selectedKey: null, typing: null }
  private moves = 0

  constructor(private readonly host: ListHost) {
    this.sends = new ListSends(host, this)
  }

  /** Closes the open field, and the open row of the project list, as the pane goes to another page. The draft stays. */
  leave(): void {
    const { rowIds, projects } = this.drawn
    if (projects.stops.includes(this.selectedKey ?? '')) this.selectedKey = null
    this.lastRows = null
    this.drawn = { ...NO_ROWS, rowIds, projects }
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

  /** Yields the cursor as the page shows another tab, unless both tabs list the projects and it is on one. */
  changeTab(isListKept: boolean): void {
    const isOnProject = this.selectedKey !== null && this.drawn.projects.stops.includes(this.selectedKey)
    if (!isListKept || !isOnProject) this.yieldCursor()
  }

  /**
   * Lets go of the sessions the rows were built from, while nobody can see the pane. The next draw that someone can see
   * builds the rows again.
   */
  rest(): void {
    this.lastRows = this.lastRows && { ...this.lastRows, read: null }
    this.still.forget()
  }

  useList(): void {
    this.sentReplies.useList()
    this.settled.use(Date.now())
  }

  private moved(isPress = false): void {
    this.moves += 1
    this.putOff.passing = null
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
    this.sends.refused(row, 'Not sent: this session is no longer open.')
    cx.notify()
    return null
  }

  sendDraft(blockId: string, cx: ScopeContext, rows = this.drawn): void {
    const trimmed = (this.drafts.get(blockId) ?? '').trim()
    const target = rows.replyTargets.get(blockId)
    if (trimmed.length === 0 || target?.isClosed) return
    const homeKey = this.homeOf(rows, target?.sessionKey, blockId, cx)
    if (!target || !homeKey) {
      this.clearTyping()
      return
    }
    const entry = this.host.provider.entryOf(target.sessionKey)
    const press: RowPress = { action: 'type', id: target.rowId, text: trimmed }
    if (entry?.queue.isRepeated(press)) return cx.notify()
    const uiPressId = this.host.presses.nextId++
    const hint = this.typingHint
    const { sessionKey, rowId, preconditions, label } = target
    const terms = { homeKey, preconditions, label, keepsOutcome: true }
    const settle = async (outcome: PressOutcome, runCx: ScopeContext) => {
      this.sentReplies.sendEnded(uiPressId, outcome.is === 'not-taken' ? outcome.reason : null)
      if (outcome.is === 'not-taken') this.host.onRefused(blockId, outcome.reason)
      if (outcome.is === 'unknown') this.sends.refused(blockId, outcome.reason)
      if (this.settleReplies()) runCx.notify()
      await this.host.readAfterPress(runCx)
    }
    this.moved(true)
    this.still.acted(blockId)
    const view = entry?.view
    this.sentReplies.add({ blockId, sessionKey, rowId, uiPressId, text: trimmed, hint, moves: this.moves }, view)
    const sending = { sessionKey, press, uiPressId }
    const isStarted = this.sends.startSending(blockId, cx, sending, { terms, settle }, reason => {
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

  /** Folds a row for later, for the next draw to open the one after it. */
  private putOffRow(id: string, cx: ScopeContext): void {
    this.clearTyping()
    this.collapsedRows.add(id)
    this.selectedKey = id
    this.moved()
    this.putOff.add(id)
    cx.notify()
  }

  /** Runs what a key does in a list. */
  apply(event: UiEvent, cx: ScopeContext): void {
    if (event.type === 'close-field') this.closeField(event.isDiscard, cx)
    else if (event.type === 'step') this.stepRow(event.ids, event.by, cx)
    else if (event.type === 'collapse') this.toggleCollapse(event.id, cx)
    else if (event.type === 'fold-all') this.toggleAllFolds(cx, event.isOpening)
  }

  /** Puts the rows that wait in their places and goes to the first, unless a field is open. */
  private placeNewRows({ newRows }: DrawnRows, cx: ScopeContext): void {
    if (newRows === null) return
    this.still.place(newRows.firstId)
    if (this.typing === null && newRows.isRow) this.selectedKey = newRows.firstId
    this.moved(true)
    cx.notify()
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
      for (const { id, isShown } of does.change.showOptions)
        isShown ? this.optionsShown.add(id) : this.optionsShown.delete(id)
      this.moved()
      cx.notify()
      return
    }
    if (does.is === 'view' && 'putOff' in does.change) return this.putOffRow(does.change.putOff, cx)
    if (button.id === NEW_ROWS_ID) return this.placeNewRows(rows, cx)
    if (button.id === RESUME_ALL_ID) {
      this.moved(true)
      for (const { sessionKey } of rows.resume.offered?.sessions ?? []) this.still.acted(`scoped:${sessionKey}/session`)
      return this.resumeAll.send(rows.resume.offered, rows.homes, this.host, this.pressErrors, cx)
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
    if (target.putAway) return this.pressPutAway(target.putAway, cx)
    const { provider, presses } = this.host
    const { press, kind } = target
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
    this.still.pressedOn(target.sessionKey, press)
    if (target.opens) {
      const entry = provider.entryOf(target.sessionKey)
      const { opens } = target
      const hereIo = hostActions?.hereIo
      if (!hereIo) return
      const ioOf = (runCx: ScopeContext) =>
        hereIo(entry?.readable?.projectFolder ?? null, entry?.machine ?? null, runCx)
      const start = (body: (runCx: ScopeContext) => Promise<void>) => this.sends.startPress(errorKey, cx, body)
      const listInput = () => this.settled.ui.listInput
      if (openHere(this.localResults, errorKey, press, opens, { entry, cx, ioOf, start, listInput })) cx.notify()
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
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') this.sends.refused(errorKey, outcome.reason)
      await this.host.readAfterPress(runCx)
    }
    const sending = { sessionKey, press, kind, uiPressId }
    const isStarted = this.sends.startSending(errorKey, cx, sending, { terms, onSent, settle })
    if (isStarted) cx.notify()
  }

  private pressPutAway(press: PutAwayPress, cx: ScopeContext): void {
    const { id } = press.row
    this.host.putAway.press(press, Date.now())
    if (press.is === 'not-now' && this.typing === id) this.clearTyping()
    if (press.is === 'undo') this.reopen(id)
    else if (this.selectedKey === id) this.yieldCursor()
    this.moved(true)
    cx.notify()
  }

  /** Opens the row an Undo brought back, unless a field is open. */
  private reopen(blockId: string, heldReply?: ScopedActionTarget['heldReply']): void {
    this.settled.bringBack(blockId)
    this.still.acted(blockId)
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
    const lastProjects = this.drawn.projects
    dropPassed(localResults)
    this.putOff.settle(collapsedRows, listed.listed)
    const now = Date.now()
    const still =
      scope.kind === 'all'
        ? this.still.inputs(shownOrder, sessions.unread, now)
        : { ...NO_STILL, firstReadsUntil: this.still.waitsUntil(lastProjects.isHeld, sessions.unread, now) }
    return {
      scope,
      ...at,
      ...listed,
      selectedKey,
      heldOwnRow: this.drawn.heldOwnRow,
      typing,
      collapsedRows,
      passing: this.putOff.passing,
      optionsShown,
      expandedFolds,
      shownOrder,
      isOpening: this.isOpening || (isSortedAfresh && typing === null),
      pressErrors,
      localResults,
      resultsInUse: resultsInUse(localResults, this.settled.ui.listInput, now),
      drafts,
      resumeAll: this.resumeAll.drawInput(key => listed.sessions.get(key), pressErrors, this.settled.ui.listInput),
      lastRowIds: this.drawn.rowIds,
      lastProjects,
      putAway: this.host.putAway.drawInput({ lastProjects, typing }, this.settled.ui, now),
      listUse: listUseOf(this.settled.ui.listInput, lastProjects, now),
      icons: this.host.icons.drawInput(),
      ...still,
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
    const last = this.lastRows?.read?.inputs
    this.workedOutWith = { selectedKey: this.selectedKey, typing: this.typing }
    this.lastRows = rowsFor(this.lastRows, isAfterCut && last ? withSessionsOf(last, inputs) : inputs, now)
    this.lastAt = at

    return this.lastRows
  }

  /** The rows last worked out, for a page nobody sees, or null when there are none yet for `at`. It builds nothing. */
  hiddenRows(at: TabRows): RowsDraw | null {
    const { lastRows, lastAt } = this
    const isForThis =
      lastAt !== null &&
      lastAt.tab === at.tab &&
      lastAt.hasOwnRow === at.hasOwnRow &&
      lastAt.ownRow === at.ownRow &&
      lastAt.hasRuns === at.hasRuns &&
      lastAt.projectsUse === at.projectsUse
    const isReading = lastRows?.projects?.isReading === true

    return isForThis && !isReading ? lastRows : null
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
    if (rows === this.lastRows && !rows.isReading) this.isOpening = false
    if (rows.read) this.still.drew(rows.read.inputs, drawn.still, rows.pressedRows)
    this.resumeAll.drew(drawn.resume)
  }
}
