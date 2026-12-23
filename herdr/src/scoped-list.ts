import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { ShownTab } from '../../core/view/tabs'
import { pressRowId } from '../../core/view/pr-press'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { LocalResult } from '../../types'
import type { Button } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { cardKeyOf } from './card-block'
import { isScopedFold, scopedFoldAllOpens } from './fold-all'
import type { HerdrProvider } from './herdr-provider'
import { notAppliedText } from './out'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'
import type { HostActions, ScopeContext } from './scope-context'
import type { HomeKey } from './session-homes'
import type { RowInputs, RowSession } from './row-inputs'
import type { Sessions } from './scope'
import { NO_ROWS, rowsFor, type DrawnRows, type RowsDraw } from './scope-draw'
import { openHere } from './scoped-open-here'
import { SentReplies } from './sent-replies'

/** What the lists of several sessions share: the sessions, one count of press ids, and what the look does as a list changes. */
export type ListHost = {
  readonly provider: HerdrProvider
  readonly presses: { nextId: number }
  /** Reads every session once a press went out, and settles every list's sent replies. */
  readAfterPress(cx: ScopeContext): Promise<void>
  onField(isMove: boolean): void
  onMoved(): void
  /** Tells the look why a press on row `blockId` was not applied. */
  onRefused(blockId: string, reason: string): void
}

/** All's list, or that of the sessions one coordinator runs: its selection, folds, open field and drafts, and the presses made on it. */
export class ScopedList {
  selectedKey: string | null = null
  readonly expandedFolds = new Set<string>()
  /** The cards of All that are open or folded, by coordinator, and the order All shows. */
  private readonly cardFolds = new Map<SessionKey, boolean>()
  private shownOrder: ShownOrder = []
  /** Whether the person comes to the list with its next draw. */
  isOpening = true
  readonly collapsedRows = new Set<string>()
  typing: string | null = null
  typingHint: string | null = null
  readonly drafts = new Map<string, string>()
  /** The session each draft was typed for, under the app home it had then. */
  private readonly draftOwners = new Map<string, { sessionKey: SessionKey; homeKey: HomeKey }>()
  readonly pressErrors = new Map<string, string>()
  /** How the opens the look ran itself went, by row, from "Opening x…" to "✓ Opened x" or why one could not run. */
  readonly localResults = new Map<string, LocalResult>()
  readonly sentReplies = new SentReplies()
  private readonly resumeAll = new ResumeAll()
  private drawn: DrawnRows = NO_ROWS
  /** The rows built last, or null once the pane went to another page. */
  private built: RowsDraw | null = null
  private moves = 0

  constructor(private readonly host: ListHost) {}

  /** Closes the open field as the pane goes to another page. Its draft stays. */
  leave(): void {
    this.built = null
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

  /**
   * Lets go of the sessions the rows were built from, while nobody can see the pane. The next draw builds them again, and
   * the person comes to the list with it, unless a reply they were typing is open there.
   */
  rest(): void {
    this.built = null
    if (this.typing === null) this.isOpening = true
  }

  private moved(): void {
    this.moves += 1
    this.host.onMoved()
  }

  private clearTyping(): void {
    if (this.typing === null) return
    this.typing = null
    this.typingHint = null
    this.host.onField(false)
  }

  openField(blockId: string, hint: string, cx: ScopeContext): void {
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
    if (text === '') this.drafts.delete(blockId)
    else this.drafts.set(blockId, text)
    const entry = this.host.provider.entryOf(this.drawn.replyTargets.get(blockId)?.sessionKey ?? '')
    if (entry) this.draftOwners.set(blockId, { sessionKey: entry.sessionKey, homeKey: entry.homeKey })
    if (prev.trim().length > 0 !== text.trim().length > 0) cx?.notify()
  }

  closeField(isDiscard: boolean, cx: ScopeContext): void {
    if (this.typing === null) return
    if (isDiscard) this.drafts.delete(this.typing)
    this.clearTyping()
    this.moved()
    cx.notify()
  }

  sendDraft(blockId: string, cx: ScopeContext): void {
    const trimmed = (this.drafts.get(blockId) ?? '').trim()
    if (trimmed.length === 0) return
    const target = this.drawn.replyTargets.get(blockId)
    if (!target) {
      this.refused(blockId, 'This item is no longer open.')
      this.clearTyping()
      cx.notify()
      return
    }
    const { provider } = this.host
    const uiPressId = this.host.presses.nextId++
    const hint = this.typingHint
    const isStarted = this.startPress(blockId, cx, async runCx => {
      const outcome = await provider.apply(
        target.sessionKey,
        { action: 'type', id: target.rowId, text: trimmed },
        {
          preconditions: target.preconditions,
          label: target.label,
          uiPressId,
          now: Date.now(),
          onSent: () => runCx.notify(),
          keepsOutcome: true,
        },
      )
      this.sentReplies.sendEnded(uiPressId, outcome.is === 'not-taken' ? outcome.reason : null)
      if (outcome.is === 'not-taken') this.host.onRefused(blockId, outcome.reason)
      if (outcome.is === 'unknown') this.refused(blockId, outcome.reason)
      if (this.settleReplies()) runCx.notify()
      await this.host.readAfterPress(runCx)
    })
    if (!isStarted) return
    this.typing = null
    this.typingHint = null
    this.moved()
    const { sessionKey, rowId } = target
    const view = provider.entryOf(sessionKey)?.view
    this.sentReplies.add({ blockId, sessionKey, rowId, uiPressId, text: trimmed, hint, moves: this.moves }, view)
    this.host.onField(false)
    cx.notify()
  }

  private refused(blockId: string, reason: string): void {
    this.pressErrors.set(blockId, reason)
    this.host.onRefused(blockId, reason)
  }

  /**
   * Starts the task that sends a press, with the row's last error cleared. When Herdr refuses to start it, the press
   * ends at once as not applied, with the reason on the row under `errorKey`, and the caller keeps what it shows.
   */
  private startPress(errorKey: string, cx: ScopeContext, body: (cx: ScopeContext) => Promise<void>): boolean {
    this.pressErrors.delete(errorKey)
    this.localResults.delete(errorKey)
    try {
      cx.spawn(body)
      return true
    } catch (e) {
      this.refused(errorKey, notAppliedText(String(e)).text)
      cx.notify()
      return false
    }
  }

  private isFoldOpen(id: string): boolean {
    const card = cardKeyOf(id)

    return card === null ? this.expandedFolds.has(id) : this.cardFolds.get(card) === true
  }

  private setFold(id: string, isOpen: boolean): void {
    const card = cardKeyOf(id)
    if (card !== null) {
      const isTypingInCard = this.typing !== null && this.drawn.cardKeys.get(this.typing) === card
      if (isTypingInCard && !isOpen) this.clearTyping()
      this.cardFolds.set(card, isOpen)
    } else if (isOpen) this.expandedFolds.add(id)
    else this.expandedFolds.delete(id)
  }

  private toggleFold(id: string, cx: ScopeContext): void {
    this.setFold(id, !this.isFoldOpen(id))
    this.moved()
    cx.notify()
  }

  toggleAllFolds(cx: ScopeContext, isOpening: boolean | null = null): void {
    const { foldIds } = this.drawn
    const isOpen = scopedFoldAllOpens(foldIds, id => this.isFoldOpen(id), isOpening)
    for (const id of foldIds) this.setFold(id, isOpen)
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

  /** Moves the cursor to the next of the shown rows `ids`, also from a row that a folded card hides. */
  stepRow(ids: readonly string[], by: 1 | -1, cx: ScopeContext): void {
    if (ids.length === 0) return
    this.clearTyping()
    const { everyRowId } = this.drawn
    const place = this.selectedKey === null ? -1 : everyRowId.indexOf(this.selectedKey)
    const ahead = by === 1 ? everyRowId.slice(place + 1) : everyRowId.slice(0, Math.max(place, 0)).reverse()
    this.selectedKey = ahead.find(id => ids.includes(id)) ?? ids.at(by === 1 ? 0 : -1) ?? null
    this.moved()
    cx.notify()
  }

  /** Runs what a key does in a list. The other events have no meaning here. */
  apply(event: UiEvent, cx: ScopeContext): void {
    if (event.type === 'close-field') this.closeField(event.isDiscard, cx)
    else if (event.type === 'step') this.stepRow(event.ids, event.by, cx)
    else if (event.type === 'collapse') this.toggleCollapse(event.id, cx)
    else if (event.type === 'fold-all') this.toggleAllFolds(cx, event.isOpening)
  }

  handleButton(button: Button, cx: ScopeContext, hostActions?: HostActions): void {
    const { does } = button
    if (does.is === 'view' && 'toggleFold' in does.change) {
      const id = does.change.toggleFold
      if (hostActions?.isAll) this.toggleAllFolds(cx, !this.isFoldOpen(id))
      else this.toggleFold(id, cx)
      return
    }
    if (button.id === RESUME_ALL_ID) {
      this.moved()
      const { provider, presses } = this.host
      this.resumeAll.send(
        provider,
        this.pressErrors,
        () => presses.nextId++,
        (runCx: ScopeContext) => this.host.readAfterPress(runCx),
        cx,
      )
      return
    }
    if (does.is === 'type') return this.openField(does.rowId, does.hint, cx)
    if (does.is === 'send') return this.sendDraft(does.rowId, cx)
    if (does.is === 'leave') return this.closeField(does.isDiscard, cx)
    const target = this.drawn.actions.get(button.id)
    if (target) this.pressTarget(target, cx, hostActions)
  }

  private pressTarget(target: ScopedActionTarget, cx: ScopeContext, hostActions?: HostActions): void {
    const { provider, presses } = this.host
    this.moved()
    if (target.focusTerminal) {
      hostActions?.focusTerminal?.(target.focusTerminal)
      cx.notify()
      return
    }
    const { press } = target
    if (!press) return
    const errorKey = `scoped:${target.sessionKey}/${pressRowId(press)}`
    if (target.opens) {
      const entry = provider.entryOf(target.sessionKey)
      const io = hostActions?.hereIo?.(entry?.readable?.projectFolder ?? null, entry?.machine ?? null)
      if (io && openHere(this.localResults, errorKey, target.opens, io, body => this.startPress(errorKey, cx, body)))
        cx.notify()
      return
    }
    const uiPressId = presses.nextId++
    const isStarted = this.startPress(errorKey, cx, async runCx => {
      const outcome = await provider.apply(target.sessionKey, press, {
        preconditions: target.preconditions,
        label: target.label,
        uiPressId,
        now: Date.now(),
        onSent: () => runCx.notify(),
      })
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') this.refused(errorKey, outcome.reason)
      await this.host.readAfterPress(runCx)
    })
    if (isStarted) cx.notify()
  }

  /** Settles the sent replies and reopens the field of one that came back. Gives whether the look changed. */
  settleReplies(): boolean {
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

  /** Drops each draft whose session id is now listed under another app home, which is another session. */
  private dropStrayDrafts(): void {
    for (const [blockId, { sessionKey, homeKey }] of this.draftOwners) {
      const listed = this.host.provider.entryOf(sessionKey)
      if (listed === undefined || listed.homeKey === homeKey) continue
      this.drafts.delete(blockId)
      if (this.typing === blockId) this.typing = this.typingHint = null
      this.draftOwners.delete(blockId)
    }
  }

  /** What the rows of `scope` are built from now, on `tab` of a coordinator's page. */
  inputsFor(sessions: Sessions, scope: Scope, tab: ShownTab): RowInputs {
    const { provider } = this.host
    const { summaries, degraded, unread, terminals, tree, followedKey } = sessions
    const entries = new Map<SessionKey, RowSession>()
    for (const { sessionKey } of summaries) {
      const entry = provider.entryOf(sessionKey)
      if (entry) entries.set(sessionKey, entry)
    }
    const {
      selectedKey,
      typing,
      collapsedRows,
      expandedFolds,
      cardFolds,
      shownOrder,
      isOpening,
      pressErrors,
      localResults,
      drafts,
    } = this
    return {
      scope,
      tab,
      listed: { summaries, degraded, unread, terminals },
      tree,
      sessions: entries,
      followedKey,
      selectedKey,
      typing,
      collapsedRows,
      expandedFolds,
      cardFolds,
      shownOrder,
      isOpening,
      pressErrors,
      localResults,
      drafts,
      resumeAll: this.resumeAll.drawInput(key => entries.get(key), pressErrors),
      lastRowIds: this.drawn.rowIds,
    }
  }

  /**
   * The rows of the list, built again only when what they are built from changed. The look calls this where a read or a
   * move changes it, so the draw after it builds none, and a draw Herdr stops leaves the rows for the next one.
   */
  rows(sessions: Sessions, scope: Scope, tab: ShownTab, now: number): RowsDraw {
    this.dropStrayDrafts()
    this.built = rowsFor(this.built, this.inputsFor(sessions, scope, tab), now)

    return this.built
  }

  /** Keeps what a finished draw showed. */
  drew(rows: RowsDraw): void {
    const { drawn } = rows
    this.drawn = drawn
    this.selectedKey = drawn.selectedKey
    this.typing = drawn.typing
    if (drawn.typing === null) this.typingHint = null
    for (const [key, isOpen] of drawn.cardFolds) this.cardFolds.set(key, isOpen)
    this.shownOrder = drawn.shownOrder
    this.isOpening = false
    this.resumeAll.drew(drawn.resume)
  }
}
