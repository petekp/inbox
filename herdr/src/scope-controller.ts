import type { SessionKey } from '../../core/domain/session-tree'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import { pressRowId } from '../../core/view/pr-press'
import type { ShownTab } from '../../core/view/tabs'
import type { Block, Button } from './blocks'
import type { TabCell } from './draw'
import type { ZoomedJump } from './draw-scoped'
import type { ReadHooks } from './entry-reads'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
import { handleScopedKey } from './scope-keys'
import { isScopedFold, scopedFoldAll } from './fold-all'
import { notAppliedText } from './out'
import { openHere } from './scoped-open-here'
import type { LocalResult } from '../../types'
import type { Place } from './place'
import type { HostActions, ScopeContext } from './scope-context'
import { ReadGate } from './reads'
import { initialPaneScope, isPinnedScope, scopeView, type PaneScope, type FooterSummary } from './scope'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'
import { NO_ROWS, drawRows, type DrawnRows, type DrawnScope } from './scope-draw'
import { SentReplies } from './sent-replies'

const SCOPED_REFRESH_MS = 3_000

/** The one key of `refreshes`: a refresh reads every session. */
const EVERY_SESSION = 'every-session'

/** What the look does as the scope moves, and as its sessions are read in the task of `cx`. */
type ScopeHooks = {
  isSessionTyping?(): boolean
  onPin?(): void
  onField?(isMove: boolean): void
  onMoved?(): void
  readHooks?(cx: ScopeContext): ReadHooks
  hasPage?(key: string): boolean
}

/** What the last finished draw showed, which presses, keys and the reply field act on. */
type Screen = { drawn: { rows: DrawnRows; scope: DrawnScope | null } }

export class ScopeController {
  scope: PaneScope = { kind: 'follow' }
  readonly provider: HerdrProvider
  tab: ShownTab = 'needsYou'
  selectedKey: string | null = null
  isHelpShown = false
  readonly expandedFolds = new Set<string>()
  readonly preferSingleSession = new Set<SessionKey>()
  pendingScrollBlockId: string | null = null
  private activeSupervisorKey: SessionKey | null = null
  typing: string | null = null
  typingHint: string | null = null
  readonly drafts = new Map<string, string>()
  readonly collapsedRows = new Set<string>()
  readonly pressErrors = new Map<string, string>()
  /** How the opens the look ran itself went, by row, from "Opening x…" to "✓ Opened x" or why one could not run. */
  readonly localResults = new Map<string, LocalResult>()
  private moves = 0
  /** Whether the person chose another page since the last finished draw. */
  private isPageChosen = false
  /** The Group or All page the pane shows, by its scope, or null for a single session's page. */
  private shownPage: string | null = null
  private initialized = false
  private pollStarted = false
  private readonly refreshes = new ReadGate()
  private isScreenVisible: () => boolean = () => true
  private pressSeq = 1
  private readonly resumeAll = new ResumeAll()
  readonly sentReplies = new SentReplies()

  constructor(
    placeOn: (machine: string | null, labelledHome?: string | null) => Place,
    private readonly hooks: ScopeHooks = {},
    readonly screen: Screen = { drawn: { rows: NO_ROWS, scope: null } },
  ) {
    this.provider = new HerdrProvider(placeOn, hooks.hasPage)
  }

  get showQuietStatus(): boolean {
    return this.expandedFolds.has(SCOPED_QUIET_FOLD_ID)
  }

  init(paneProps: unknown, isChecking: boolean, isVisible: () => boolean, cx: ScopeContext): void {
    if (!this.initialized) {
      this.initialized = true
      this.scope = initialPaneScope(paneProps)
      this.isScreenVisible = isVisible
    }
    if (!isChecking && !this.pollStarted) {
      this.pollStarted = true
      cx.timer.every(SCOPED_REFRESH_MS, tickCx => {
        if (this.isScreenVisible()) this.refresh(tickCx)
      })
    }
  }

  isPinned(): boolean {
    return isPinnedScope(this.scope)
  }

  isShowingZoomed(followedAddress: string | null, now: number): boolean {
    return this.isPinned() || this.viewFor(followedAddress, now).isZoomed
  }

  enterSingleSession(key: SessionKey, cx: ScopeContext): void {
    this.isPageChosen = true
    this.preferSingleSession.add(key)
    this.activeSupervisorKey = null
    this.scope = { kind: 'follow' }
    this.selectedKey = null
    this.isHelpShown = false
    this.clearTyping()
    this.moved()
    this.hooks.onPin?.()
    cx.notify()
  }

  enterGroup(rootKey: SessionKey, focusedKey: SessionKey | null, isFocusedSupervisor: boolean, cx: ScopeContext): void {
    this.isPageChosen = true
    this.preferSingleSession.delete(rootKey)
    if (rootKey === focusedKey && isFocusedSupervisor) {
      this.activeSupervisorKey = focusedKey
      this.scope = { kind: 'follow' }
      this.selectedKey = null
      this.isHelpShown = false
      this.clearTyping()
      this.moved()
      this.hooks.onPin?.()
      cx.notify()
      return
    }
    this.setScope({ kind: 'fleet', rootKey }, cx)
  }

  jumpTo(jump: ZoomedJump, cx: ScopeContext): void {
    if (jump.foldId) this.expandedFolds.add(jump.foldId)
    this.clearTyping()
    if (jump.selectRow) {
      this.selectedKey = jump.selectRow
      this.collapsedRows.delete(jump.selectRow)
    }
    this.pendingScrollBlockId = jump.targetBlockId
    this.isHelpShown = false
    this.moved()
    cx.notify()
  }

  private moved(): void {
    this.moves += 1
    this.hooks.onMoved?.()
  }

  syncTerminals(
    rawTerminals: readonly HerdrTerminalRecord[],
    isChecking: boolean,
    cx: ScopeContext,
    now = Date.now(),
    followed: string | null = null,
  ): void {
    const dirty = this.provider.syncTerminals(rawTerminals, now, followed)
    if (dirty.length > 0 && !isChecking) this.refresh(cx)
  }

  /** Herdr can refuse a task. A later tick retries the read. */
  private refresh(cx: ScopeContext): void {
    this.refreshes.run(EVERY_SESSION, true, cx, async runCx => {
      await this.readAll(runCx)
      if (this.settleReplies()) runCx.notify()
    })
  }

  private readAll(cx: ScopeContext): Promise<boolean> {
    return this.provider.refresh(cx, true, Date.now(), this.hooks.readHooks?.(cx) ?? { changed: () => cx.notify() })
  }

  private clearTyping(): void {
    if (this.typing === null) return
    this.typing = null
    this.typingHint = null
    this.hooks.onField?.(false)
  }

  /**
   * Keeps the page on screen when the person opens a field on it, though they chose another page whose draw Herdr
   * stopped. Their last press decides.
   */
  stayOnScreen(): void {
    const { scope: shown } = this.screen.drawn
    if (!this.isPageChosen || shown === null) return
    this.isPageChosen = false
    this.scope = shown.scope
    this.activeSupervisorKey = shown.activeSupervisorKey
    if (shown.coreScope.kind === 'fleet') this.preferSingleSession.delete(shown.coreScope.rootKey)
    for (const id of shown.expandedFolds) this.expandedFolds.add(id)
  }

  openField(blockId: string, hint: string, cx: ScopeContext): void {
    this.stayOnScreen()
    this.isHelpShown = false
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    this.typing = blockId
    this.typingHint = hint
    this.moved()
    this.hooks.onField?.(true)
    cx.notify()
  }

  editDraft(blockId: string, text: string, cx?: ScopeContext): void {
    const prev = this.drafts.get(blockId) ?? ''
    if (text === '') this.drafts.delete(blockId)
    else this.drafts.set(blockId, text)
    if (prev.trim().length > 0 !== text.trim().length > 0) cx?.notify()
  }

  closeField(isDiscard: boolean, cx: ScopeContext): void {
    if (this.typing === null) return
    if (isDiscard) this.drafts.delete(this.typing)
    this.typing = null
    this.typingHint = null
    this.moved()
    this.hooks.onField?.(false)
    cx.notify()
  }

  sendDraft(blockId: string, cx: ScopeContext): void {
    const trimmed = (this.drafts.get(blockId) ?? '').trim()
    if (trimmed.length === 0) return
    const target = this.screen.drawn.rows.replyTargets.get(blockId)
    if (!target) {
      this.pressErrors.set(blockId, 'This item is no longer open.')
      this.clearTyping()
      cx.notify()
      return
    }
    const uiPressId = this.pressSeq++
    const hint = this.typingHint
    const isStarted = this.startPress(blockId, cx, async runCx => {
      const outcome = await this.provider.apply(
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
      if (outcome.is === 'unknown') this.pressErrors.set(blockId, outcome.reason)
      if (this.settleReplies()) runCx.notify()
      await this.readAfterPress(runCx)
    })
    if (!isStarted) return
    this.typing = null
    this.typingHint = null
    this.moved()
    const { sessionKey, rowId } = target
    const view = this.provider.entryOf(sessionKey)?.view
    this.sentReplies.add({ blockId, sessionKey, rowId, uiPressId, text: trimmed, hint, moves: this.moves }, view)
    this.hooks.onField?.(false)
    cx.notify()
  }

  private reopenField(blockId: string, hint: string | null): void {
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    this.typing = blockId
    this.typingHint = hint
    this.hooks.onField?.(false)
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
      this.pressErrors.set(errorKey, notAppliedText(String(e)).text)
      cx.notify()
      return false
    }
  }

  setScope(next: PaneScope, cx: ScopeContext): void {
    this.isPageChosen = true
    this.scope = next
    this.expandedFolds.clear()
    this.selectedKey = null
    this.isHelpShown = false
    this.clearTyping()
    this.moved()
    if (isPinnedScope(next)) this.hooks.onPin?.()
    cx.notify()
    if (this.isPinned()) this.refresh(cx)
  }

  toggleFold(id: string, cx: ScopeContext): void {
    if (this.expandedFolds.has(id)) this.expandedFolds.delete(id)
    else this.expandedFolds.add(id)
    this.moved()
    cx.notify()
  }

  toggleAllFolds(cx: ScopeContext, isOpening: boolean | null = null): void {
    scopedFoldAll(this.expandedFolds, this.screen.drawn.rows.foldIds, isOpening)
    this.moved()
    cx.notify()
  }

  toggleHelp(cx: ScopeContext): void {
    this.clearTyping()
    this.isHelpShown = !this.isHelpShown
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

  pickTab(tab: ShownTab, cx: ScopeContext): void {
    this.tab = tab
    this.isHelpShown = false
    this.selectedKey = null
    this.clearTyping()
    this.moved()
    cx.notify()
  }

  handleButton(button: Button, cx: ScopeContext, hostActions?: HostActions): void {
    if (button.does.is === 'view' && 'toggleFold' in button.does.change) {
      const id = button.does.change.toggleFold
      if (hostActions?.isAll) this.toggleAllFolds(cx, !this.expandedFolds.has(id))
      else this.toggleFold(id, cx)
      return
    }
    if (button.id === RESUME_ALL_ID) {
      this.moved()
      this.resumeAll.send(this.provider, this.pressErrors, () => this.pressSeq++, this.readAfterPress, cx)
      return
    }
    if (button.does.is === 'type') {
      this.openField(button.does.rowId, button.does.hint, cx)
      return
    }
    if (button.does.is === 'send') {
      this.sendDraft(button.does.rowId, cx)
      return
    }
    if (button.does.is === 'leave') {
      this.closeField(button.does.isDiscard, cx)
      return
    }
    if (button.does.is === 'view' && ('toggleHelp' in button.does.change || 'isHelpShown' in button.does.change)) {
      this.toggleHelp(cx)
      return
    }
    const target = this.screen.drawn.rows.actions.get(button.id)
    if (!target) return
    this.moved()
    if (target.focusTerminal) {
      hostActions?.focusTerminal?.(target.focusTerminal)
      cx.notify()
      return
    }
    if (!target.press) return
    const press = target.press
    const errorKey = `scoped:${target.sessionKey}/${pressRowId(press)}`
    if (target.opens) {
      const entry = this.provider.entryOf(target.sessionKey)
      const io = hostActions?.hereIo?.(entry?.readable?.projectFolder ?? null, entry?.machine ?? null)
      if (io && openHere(this.localResults, errorKey, target.opens, io, body => this.startPress(errorKey, cx, body)))
        cx.notify()
      return
    }
    const uiPressId = this.pressSeq++
    const isStarted = this.startPress(errorKey, cx, async runCx => {
      const outcome = await this.provider.apply(target.sessionKey, press, {
        preconditions: target.preconditions,
        label: target.label,
        uiPressId,
        now: Date.now(),
        onSent: () => runCx.notify(),
      })
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') {
        this.pressErrors.set(errorKey, outcome.reason)
      }
      await this.readAfterPress(runCx)
    })
    if (isStarted) cx.notify()
  }

  private readonly readAfterPress = async (cx: ScopeContext): Promise<void> => {
    await this.readAll(cx)
    this.settleReplies()
    cx.notify()
  }

  /** Settles the sent replies and reopens the field of one that came back. Gives whether the look changed. */
  private settleReplies(): boolean {
    const { drafts, pressErrors, typing, moves } = this
    const now = { drafts, pressErrors, typing, moves, nextPressId: this.pressSeq }
    const { back, isChanged } = this.sentReplies.settle(now, key => this.provider.entryOf(key))
    for (const { blockId, hint } of back) this.reopenField(blockId, hint)
    return isChanged
  }

  handleKey(
    key: string,
    tabs: TabCell[],
    blocks: Block[],
    cx: ScopeContext,
    hostActions: HostActions & {
      isShowingZoomed?: boolean
      footer?: FooterSummary
      leave: () => void
      pickSessionTab?: (tab: ShownTab) => void
      pickGroupTab?: () => void
      pickAllTab?: () => void
    },
  ): boolean {
    return handleScopedKey(
      key,
      tabs,
      blocks,
      {
        scope: this.scope,
        isShowingZoomed: hostActions.isShowingZoomed ?? this.isPinned(),
        isHelpShown: this.isHelpShown,
        typing: this.typing,
        footer: hostActions.footer ?? this.viewFor(null, Date.now()).footer,
      },
      {
        toggleHelp: () => this.toggleHelp(cx),
        toggleAllFolds: () => this.toggleAllFolds(cx),
        closeField: isDiscard => this.closeField(isDiscard, cx),
        pickTab: tab => this.pickTab(tab, cx),
        stepRow: (ids, by) => this.stepRow(ids, by, cx),
        toggleCollapse: id => this.toggleCollapse(id, cx),
        handleButton: button => this.handleButton(button, cx, hostActions),
        leave: hostActions.leave,
        pickSessionTab: hostActions.pickSessionTab,
        pickGroupTab: hostActions.pickGroupTab,
        pickAllTab: hostActions.pickAllTab,
      },
    )
  }

  /** What the pane shows for the followed terminal. It changes nothing. */
  viewFor(followedAddress: string | null, now: number) {
    const { scope, preferSingleSession: single, activeSupervisorKey: sup } = this
    return scopeView(
      this.provider,
      followedAddress,
      now,
      scope,
      single,
      sup,
      this.typing !== null,
      this.hooks.isSessionTyping?.() ?? false,
    )
  }

  /** The view for the followed terminal, with the scope it settled on kept. */
  settleScope(followedAddress: string | null, now: number) {
    const view = this.viewFor(followedAddress, now)
    this.settled(view)
    return view
  }

  /**
   * Keeps the scope a view settled on, as when a Group unpins once its root has no running child. A change of the page
   * shown counts as a move.
   */
  private settled({ scope, activeSupervisorKey, isZoomed, coreScope }: ReturnType<ScopeController['viewFor']>): void {
    this.scope = scope
    this.activeSupervisorKey = activeSupervisorKey
    const page = isZoomed ? JSON.stringify(coreScope) : null
    if (page !== this.shownPage) this.moves += 1
    this.shownPage = page
  }

  /** What a Group or All page shows, with what `drew` keeps of it once the draw has finished. */
  drawZoomed(followedAddress: string | null, now: number, info = this.viewFor(followedAddress, now)) {
    const { scoped, footer, focusedKey, coreScope } = info
    const pageTitle = coreScope.kind === 'fleet' ? (footer.groupTitle ?? 'Group') : 'All sessions'
    const canEscapeToSession = coreScope.kind === 'fleet' && focusedKey !== null && coreScope.rootKey === focusedKey
    const result = this.drawRows(info, now, { pageTitle, canEscapeToSession })
    return { ...result, footer, view: scoped, focusedKey, coreScope }
  }

  /** The rows of the followed scope at `now`, as a finished draw shows them. */
  draw(followedAddress: string | null, now: number) {
    const info = this.settleScope(followedAddress, now)
    const result = this.drawRows(info, now)
    this.screen.drawn.rows = result.drawn
    this.drew(result.drawn, info)
    return { ...result, footer: info.footer, view: info.scoped }
  }

  private drawRows(
    { scoped, isZoomed }: Pick<ReturnType<ScopeController['viewFor']>, 'scoped' | 'isZoomed'>,
    now: number,
    group?: { pageTitle: string; canEscapeToSession: boolean },
  ) {
    const { selectedKey, collapsedRows, pressErrors, localResults, drafts, provider, resumeAll } = this
    const { tab, showQuietStatus, expandedFolds } = this
    const last = this.screen.drawn.rows
    const typing = isZoomed ? this.typing : null
    const rows = { selectedKey, collapsedRows, pressErrors, localResults, typing, drafts }
    return drawRows({ ...rows, scoped, now, group, provider, resumeAll, tab, showQuietStatus, expandedFolds, last })
  }

  /**
   * Follows a finished draw of `view`: `drawn` of a Group or All page, or null for a session's page, which closes a
   * field. When Herdr stops the look within it, the next draw comes to the same answers.
   */
  drew(drawn: DrawnRows | null, view: ReturnType<ScopeController['viewFor']>): void {
    this.settled(view)
    this.isPageChosen = false
    if ((drawn?.typing ?? null) === null) {
      this.typing = null
      this.typingHint = null
    }
    if (drawn === null) return
    this.selectedKey = drawn.selectedKey
    this.resumeAll.drew(drawn.resume)
  }
}
