import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import { pressRowId } from '../../core/view/pr-press'
import type { ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { LocalResult } from '../../types'
import { isSelectableRow, type Button } from './blocks'
import { drawAllScreen } from './draw-all'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { isScopedFold, scopedFoldAll, scopedFoldsIn } from './fold-all'
import type { HerdrProvider } from './herdr-provider'
import { notAppliedText } from './out'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'
import type { HostActions, ScopeContext } from './scope-context'
import type { HomeKey } from './session-homes'
import { openHere } from './scoped-open-here'
import { SentReplies } from './sent-replies'

/** What the All and Group lists share: the sessions, one count of press ids, and what the look does as a list changes. */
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

/** One All or Group list: its selection, folds, open field and drafts, and the presses made on it. */
export class ScopedList {
  selectedKey: string | null = null
  readonly expandedFolds = new Set<string>()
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
  private drawnRowIds: readonly string[] = []
  private drawnFoldIds: readonly string[] = []
  private moves = 0
  private actions = new Map<string, ScopedActionTarget>()
  private replyTargets = new Map<string, ScopedReplyTarget>()

  constructor(private readonly host: ListHost) {}

  /** Closes the open field as the pane goes to another page. Its draft stays. */
  leave(): void {
    this.typing = null
    this.typingHint = null
    this.moves += 1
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
    const entry = this.host.provider.entryOf(this.replyTargets.get(blockId)?.sessionKey ?? '')
    if (entry) this.draftOwners.set(blockId, entry)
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
    const target = this.replyTargets.get(blockId)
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

  private toggleFold(id: string, cx: ScopeContext): void {
    if (this.expandedFolds.has(id)) this.expandedFolds.delete(id)
    else this.expandedFolds.add(id)
    this.moved()
    cx.notify()
  }

  toggleAllFolds(cx: ScopeContext, isOpening: boolean | null = null): void {
    scopedFoldAll(this.expandedFolds, this.drawnFoldIds, isOpening)
    this.moved()
    cx.notify()
  }

  toggleCollapse(blockId: string, cx: ScopeContext): void {
    if (isScopedFold(blockId)) {
      this.toggleFold(blockId, cx)
      return
    }
    this.clearTyping()
    this.moved()
    if (this.collapsedRows.has(blockId)) {
      this.collapsedRows.delete(blockId)
      this.selectedKey = blockId
    } else if (this.selectedKey === blockId) {
      this.collapsedRows.add(blockId)
    } else {
      this.selectedKey = blockId
    }
    cx.notify()
  }

  selectRow(blockId: string, cx: ScopeContext): void {
    if (this.typing !== blockId) this.clearTyping()
    this.moved()
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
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
      if (hostActions?.isAll) this.toggleAllFolds(cx, !this.expandedFolds.has(id))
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
    const target = this.actions.get(button.id)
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
      this.draftOwners.delete(blockId)
      if (this.typing === blockId) this.typing = this.typingHint = null
    }
  }

  /** Draws the list for `view`. `followedKey` is the session on the terminal the look follows. */
  draw(view: ScopedView, now: number, followedKey: SessionKey | null): ScopedDrawResult & { wakeAt: number | null } {
    const { provider } = this.host
    this.dropStrayDrafts()
    const render = () =>
      drawAllScreen({
        view,
        followedKey,
        resumeAll: this.resumeAll.drawInput(key => provider.entryOf(key), this.pressErrors),
        selectedKey: this.selectedKey,
        collapsedRows: this.collapsedRows,
        expandedFolds: this.expandedFolds,
        pressErrors: this.pressErrors,
        localResults: new Map([...this.localResults].filter(([, r]) => r.state !== 'done' || now - r.at < SETTLED_MS)),
        typing: this.typing,
        drafts: this.drafts,
        now,
        lookup: (key: SessionKey) => provider.entryOf(key),
      })
    let result = render()
    const rowIds = result.blocks.filter(isSelectableRow).map(b => b.id)
    const selected = this.selectedKey
    if (selected !== null && !rowIds.includes(selected) && this.drawnRowIds.includes(selected)) {
      this.selectedKey = rowAfterClose(
        this.drawnRowIds.map(id => ({ id, isWaiting: rowIds.includes(id) })),
        selected,
      )
      result = render()
    }
    this.drawnRowIds = result.blocks.filter(isSelectableRow).map(b => b.id)
    this.drawnFoldIds = scopedFoldsIn(result.blocks)
    if (result.selectedKey !== null) this.selectedKey = result.selectedKey
    this.actions = result.actions
    this.replyTargets = result.replyTargets
    if (this.typing !== null && !this.replyTargets.has(this.typing)) {
      this.typing = null
      this.typingHint = null
    }
    const wakeAt = this.resumeAll.drew(result.resumeAll?.offered ?? null, result.resumeAll?.isResultShown ?? false, now)
    return { ...result, wakeAt }
  }
}
