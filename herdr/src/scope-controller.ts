import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import type { ScopedView } from '../../core/view/scoped-view'
import { pressRowId } from '../../core/view/pr-press'
import type { ShownTab } from '../../core/view/tabs'
import { isSelectableRow, type Block, type Button } from './blocks'
import type { TabCell } from './draw'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult, type ScopedReplyTarget } from './draw-scoped'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
import { handleScopedKey } from './scope-keys'
import { scopedFoldAllOpens, scopedFoldsIn } from './fold-all'
import { drawAllScreen } from './draw-all'
import type { ZoomedJump } from './draw-scoped'
import { notAppliedText } from './out'
import { runHere, type HereEffect, type HereIo } from './run-here'
import { pendingResult } from '../../core/view/pressed'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import type { Place, ReadClock } from './place'
import { ReadGate } from './reads'
import { initialPaneScope, isPinnedScope, scopeView, type PaneScope, type FooterSummary } from './scope'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'

export type ScopeContext = ReadClock & {
  notify(): void
  spawn(body: (cx: ScopeContext) => Promise<void>): unknown
  timer: { every(ms: number, fn: (cx: ScopeContext) => void): unknown }
}

/** What a press's opens run with, for a session's project folder and the machine its host runs on. */
type HereIoOf = (projectFolder: string | null, machine: string | null) => HereIo

/** What the look's host does for the look's buttons: focus a session's terminal, and run opens on this computer. */
type HostActions = { focusTerminal?: (terminal: string) => void; hereIo?: HereIoOf }

const SCOPED_REFRESH_MS = 3_000

/** The one key of `refreshes`: a refresh reads every session. */
const EVERY_SESSION = 'every-session'

export class ScopeController {
  scope: PaneScope = { kind: 'follow' }
  readonly provider: HerdrProvider
  tab: ShownTab = 'needsYou'
  selectedKey: string | null = null
  private drawnRowIds: readonly string[] = []
  private drawnFoldIds: readonly string[] = []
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
  private actions = new Map<string, ScopedActionTarget>()
  private replyTargets = new Map<string, ScopedReplyTarget>()
  private initialized = false
  private pollStarted = false
  private readonly refreshes = new ReadGate()
  private isScreenVisible: () => boolean = () => true
  private pressSeq = 1
  private isSessionTyping: () => boolean
  private readonly resumeAll = new ResumeAll()
  private onPin?: () => void
  private onField?: (isMove: boolean) => void
  private onMoved?: () => void

  constructor(
    placeOn: (machine: string | null, labelledHome?: string | null) => Place,
    hooks?: {
      isSessionTyping?: () => boolean
      onPin?: () => void
      onField?: (isMove: boolean) => void
      onMoved?: () => void
    },
  ) {
    this.provider = new HerdrProvider(placeOn)
    this.isSessionTyping = hooks?.isSessionTyping ?? (() => false)
    this.onPin = hooks?.onPin
    this.onField = hooks?.onField
    this.onMoved = hooks?.onMoved
  }

  get showQuietStatus(): boolean {
    return this.expandedFolds.has('scoped-quiet')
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
    this.preferSingleSession.add(key)
    this.activeSupervisorKey = null
    this.scope = { kind: 'follow' }
    this.selectedKey = null
    this.isHelpShown = false
    this.clearTyping()
    this.moved()
    this.onPin?.()
    cx.notify()
  }

  enterGroup(rootKey: SessionKey, focusedKey: SessionKey | null, isFocusedSupervisor: boolean, cx: ScopeContext): void {
    this.preferSingleSession.delete(rootKey)
    if (rootKey === focusedKey && isFocusedSupervisor) {
      this.activeSupervisorKey = focusedKey
      this.scope = { kind: 'follow' }
      this.selectedKey = null
      this.isHelpShown = false
      this.clearTyping()
      this.moved()
      this.onPin?.()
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
    this.onMoved?.()
  }

  syncTerminals(
    rawTerminals: readonly HerdrTerminalRecord[],
    isChecking: boolean,
    cx: ScopeContext,
    now = Date.now(),
  ): void {
    const dirty = this.provider.syncTerminals(rawTerminals, now)
    if (dirty.length > 0 && !isChecking) this.refresh(cx)
  }

  /** Herdr can refuse a task. A later tick can retry the same read. */
  private refresh(cx: ScopeContext): void {
    this.refreshes.run(EVERY_SESSION, true, cx, async runCx => {
      await this.provider.refresh(runCx, true, Date.now(), () => runCx.notify())
    })
  }

  private clearTyping(): void {
    if (this.typing === null) return
    this.typing = null
    this.typingHint = null
    this.onField?.(false)
  }

  openField(blockId: string, hint: string, cx: ScopeContext): void {
    this.isHelpShown = false
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    this.typing = blockId
    this.typingHint = hint
    this.moved()
    this.onField?.(true)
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
    this.onField?.(false)
    cx.notify()
  }

  sendDraft(blockId: string, cx: ScopeContext): void {
    const raw = this.drafts.get(blockId) ?? ''
    const trimmed = raw.trim()
    if (trimmed.length === 0) return
    const target = this.replyTargets.get(blockId)
    if (!target) {
      this.pressErrors.set(blockId, 'This item is no longer open.')
      this.clearTyping()
      cx.notify()
      return
    }
    const uiPressId = this.pressSeq++
    const hint = this.typingHint
    let sent = { tab: this.tab, moves: this.moves }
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
        },
      )
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') {
        // Preserve the typed reply if delivery failed so nothing is lost.
        if (!this.drafts.has(blockId)) this.drafts.set(blockId, raw)
        this.pressErrors.set(blockId, outcome.reason)
      }
      const hasNotMoved =
        this.tab === sent.tab && this.typing === null && this.moves === sent.moves && this.pressSeq === uiPressId + 1
      if (outcome.is === 'not-taken' && hasNotMoved) this.reopenField(blockId, hint)
      await this.provider.refresh(runCx, false, Date.now())
      runCx.notify()
    })
    if (!isStarted) return
    this.drafts.delete(blockId)
    this.typing = null
    this.typingHint = null
    this.moved()
    sent = { tab: this.tab, moves: this.moves }
    this.onField?.(false)
    cx.notify()
  }

  private reopenField(blockId: string, hint: string | null): void {
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    this.typing = blockId
    this.typingHint = hint
    this.onField?.(false)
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

  /** Local opens run on this computer without sending the press to the remote host. */
  private openHere(errorKey: string, key: SessionKey, opens: HereEffect[], hereIo: HereIoOf, cx: ScopeContext): void {
    const entry = this.provider.entryOf(key)
    const projectFolder = entry?.readable?.projectFolder ?? null
    const pending = pendingResult(opens, Date.now())
    const isStarted = this.startPress(errorKey, cx, async runCx => {
      const result = await runHere(opens, pending, hereIo(projectFolder, entry?.machine ?? null)).catch(
        (e: unknown): LocalResult => ({
          ...pending,
          state: 'failed',
          parts: pending.parts.slice(0, 1).map(p => ({ ...p, error: String(e) })),
        }),
      )
      if (this.localResults.get(errorKey) !== pending) return
      this.localResults.set(errorKey, result)
      runCx.notify()
      try {
        await runCx.sleep(SETTLED_MS)
      } catch {
        return
      }
      runCx.notify()
    })
    if (!isStarted) return
    this.localResults.set(errorKey, pending)
    cx.notify()
  }

  setScope(next: PaneScope, cx: ScopeContext): void {
    this.scope = next
    this.expandedFolds.clear()
    this.selectedKey = null
    this.isHelpShown = false
    this.clearTyping()
    this.moved()
    if (isPinnedScope(next)) this.onPin?.()
    cx.notify()
    if (this.isPinned()) this.refresh(cx)
  }

  toggleFold(id: string, cx: ScopeContext): void {
    if (this.expandedFolds.has(id)) this.expandedFolds.delete(id)
    else this.expandedFolds.add(id)
    this.moved()
    cx.notify()
  }

  toggleAllFolds(cx: ScopeContext): void {
    const isOpening = scopedFoldAllOpens(this.expandedFolds, this.drawnFoldIds)
    for (const id of this.drawnFoldIds) {
      if (isOpening) this.expandedFolds.add(id)
      else this.expandedFolds.delete(id)
    }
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
    if (blockId === 'scoped-quiet' || blockId === 'all-prs' || blockId === 'all-finds') {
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
      this.toggleFold(button.does.change.toggleFold, cx)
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
    const target = this.actions.get(button.id)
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
      if (hostActions?.hereIo) this.openHere(errorKey, target.sessionKey, target.opens, hostActions.hereIo, cx)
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
    await this.provider.refresh(cx, false, Date.now())
    cx.notify()
  }

  handleKey(
    key: string,
    tabs: TabCell[],
    blocks: Block[],
    cx: ScopeContext,
    hostActions: {
      isShowingZoomed?: boolean
      footer?: FooterSummary
      leave: () => void
      focusTerminal?: (terminal: string) => void
      hereIo?: HereIoOf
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

  viewFor(followedAddress: string | null, now: number) {
    const view = scopeView(
      this.provider,
      followedAddress,
      now,
      this.scope,
      this.preferSingleSession,
      this.activeSupervisorKey,
      this.typing !== null,
      this.isSessionTyping(),
    )
    this.scope = view.scope
    this.activeSupervisorKey = view.activeSupervisorKey
    if (!view.isZoomed) {
      this.typing = null
      this.typingHint = null
    }
    return view
  }

  drawZoomed(followedAddress: string | null, now: number, info = this.viewFor(followedAddress, now)) {
    const { scoped, footer, focusedKey, coreScope } = info
    const pageTitle = coreScope.kind === 'fleet' ? (footer.groupTitle ?? 'Group') : 'All sessions'
    const canEscapeToSession = coreScope.kind === 'fleet' && focusedKey !== null && coreScope.rootKey === focusedKey
    const result = this.drawRows(scoped, now, { pageTitle, canEscapeToSession })
    return { ...result, footer, view: scoped, focusedKey, coreScope }
  }

  draw(followedAddress: string | null, now: number) {
    const { scoped, footer } = this.viewFor(followedAddress, now)
    return { ...this.drawRows(scoped, now), footer, view: scoped }
  }

  private drawRows(
    scoped: ScopedView,
    now: number,
    group?: { pageTitle: string; canEscapeToSession: boolean },
  ): ScopedDrawResult & { wakeAt: number | null } {
    const render = () => {
      const props = {
        view: scoped,
        resumeAll: this.resumeAll.drawInput(scoped.scope, key => this.provider.entryOf(key), this.pressErrors),
        selectedKey: this.selectedKey,
        collapsedRows: this.collapsedRows,
        pressErrors: this.pressErrors,
        localResults: new Map([...this.localResults].filter(([, r]) => r.state !== 'done' || now - r.at < SETTLED_MS)),
        typing: this.typing,
        drafts: this.drafts,
        now,
        lookup: (key: SessionKey) => this.provider.entryOf(key),
      }
      return group
        ? drawAllScreen({ ...props, ...group, expandedFolds: this.expandedFolds })
        : drawScopedScreen({ ...props, tab: this.tab, showQuietStatus: this.showQuietStatus })
    }
    let result = render()
    const rowIds = result.blocks.filter(isSelectableRow).map(b => b.id)
    const isSelectedGone =
      this.selectedKey !== null && !rowIds.includes(this.selectedKey) && this.drawnRowIds.includes(this.selectedKey)
    if (isSelectedGone && this.selectedKey !== null) {
      this.selectedKey = rowAfterClose(
        this.drawnRowIds.map(id => ({ id, isWaiting: rowIds.includes(id) })),
        this.selectedKey,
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
