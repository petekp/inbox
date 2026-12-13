import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import { buildScopedView, type ScopedView } from '../../core/view/scoped-view'
import { pressRowId } from '../../core/view/pr-press'
import { shownTabs, type ShownTab } from '../../core/view/tabs'
import { isSelectableRow, type Block, type Button } from './blocks'
import type { TabCell } from './draw'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult, type ScopedReplyTarget } from './draw-scoped'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
import { keyMove } from './keys'
import { notAppliedText } from './out'
import { runHere, type HereEffect, type HereIo } from './run-here'
import { pendingResult } from '../../core/view/pressed'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import type { Place, ReadClock } from './place'
import { ReadGate } from './reads'
import { ResumeAll, RESUME_ALL_ID } from './resume-all'
import {
  initialPaneScope,
  isPinnedScope,
  scopeChipsOf,
  scopeMenuMove,
  toCoreScope,
  type PaneScope,
  type ScopeBarModel,
  type ScopeMenuItem,
} from './scope'

type ScopeContext = ReadClock & {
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

/**
 * Coordinates multi-session `PaneScope`, background `HerdrProvider` refreshes, the selected and open ask
 * rows on Status and Asks, and scoped press dispatch without keeping timers during `herdr-app check`.
 */
export class ScopeController {
  scope: PaneScope = { kind: 'follow' }
  readonly provider: HerdrProvider
  tab: ShownTab = 'needsYou'
  selectedKey: string | null = null
  /** The selectable rows of the last draw, in order, so a selected row that disappears hands the selection to its neighbor. */
  private drawnRowIds: readonly string[] = []
  isHelpShown = false
  scopeMenuOpen = false
  scopeMenuIndex = 0
  showQuietStatus = false
  typing: string | null = null
  typingHint: string | null = null
  readonly drafts = new Map<string, string>()
  readonly collapsedRows = new Set<string>()
  readonly pressErrors = new Map<string, string>()
  /** How the opens the look ran itself went, by row, from "Opening x…" to "✓ Opened x" or why one could not run. */
  readonly localResults = new Map<string, LocalResult>()
  /** How many moves the person has made, so a reply that comes back can tell whether they moved since. */
  private moves = 0
  private actions = new Map<string, ScopedActionTarget>()
  private replyTargets = new Map<string, ScopedReplyTarget>()
  private initialized = false
  private pollStarted = false
  private readonly refreshes = new ReadGate()
  private isScreenVisible: () => boolean = () => true
  private pressSeq = 1
  private readonly resumeAll = new ResumeAll()
  private onPin?: () => void
  private onField?: (isMove: boolean) => void
  private onMoved?: () => void

  constructor(
    placeOn: (machine: string | null, labelledHome?: string | null) => Place,
    hooks?: { onPin?: () => void; onField?: (isMove: boolean) => void; onMoved?: () => void },
  ) {
    this.provider = new HerdrProvider(placeOn)
    this.onPin = hooks?.onPin
    this.onField = hooks?.onField
    this.onMoved = hooks?.onMoved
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

  /**
   * Reads every session in one task. A refresh asked for while one runs waits as one more pass, so a burst of draws that
   * each find a terminal changed starts no task of its own. A refresh Herdr refuses to start is skipped, and the next
   * draw or tick asks again.
   */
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

  /**
   * Opens a refused reply's field again with its draft, as the single-session look does when the person has not moved
   * since they sent it. The field takes the keys when the look holds them.
   */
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

  /**
   * Runs a Local press's opens on this computer, as the single-session look runs them, with "Opening x…" on its row
   * and then how they went. A done result clears `SETTLED_MS` after the press, and a failed one stays until the row's
   * next press. The session's host is not told.
   */
  private openHere(errorKey: string, key: SessionKey, opens: HereEffect[], hereIo: HereIoOf, cx: ScopeContext): void {
    const entry = this.provider.entryOf(key)
    const projectFolder = entry?.held.read?.is === 'read' ? entry.held.read.projectFolder : null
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
    this.scopeMenuOpen = false
    this.showQuietStatus = false
    this.selectedKey = null
    this.isHelpShown = false
    this.clearTyping()
    this.moved()
    if (isPinnedScope(next)) this.onPin?.()
    cx.notify()
    if (this.isPinned()) this.refresh(cx)
  }

  toggleScopeMenu(cx: ScopeContext, menuItems: readonly ScopeMenuItem[] = []): void {
    this.clearTyping()
    this.isHelpShown = false
    this.scopeMenuOpen = !this.scopeMenuOpen
    if (this.scopeMenuOpen && menuItems.length > 0) {
      const activeIdx = menuItems.findIndex(item => item.isActive)
      this.scopeMenuIndex = activeIdx >= 0 ? activeIdx : 0
    }
    this.moved()
    cx.notify()
  }

  closeScopeMenu(cx: ScopeContext): void {
    if (!this.scopeMenuOpen) return
    this.scopeMenuOpen = false
    cx.notify()
  }

  selectScopeMenuItem(index: number, menuItems: readonly ScopeMenuItem[], cx: ScopeContext): void {
    const item = menuItems[index]
    if (!item) {
      this.closeScopeMenu(cx)
      return
    }
    this.setScope(item.scope, cx)
  }

  toggleQuietStatus(cx: ScopeContext): void {
    this.showQuietStatus = !this.showQuietStatus
    this.moved()
    cx.notify()
  }

  jumpAllAsks(cx: ScopeContext): void {
    this.scope = { kind: 'all' }
    this.scopeMenuOpen = false
    this.showQuietStatus = false
    this.tab = 'needsYou'
    this.selectedKey = null
    this.isHelpShown = false
    this.clearTyping()
    this.moved()
    this.onPin?.()
    cx.notify()
    this.refresh(cx)
  }

  toggleHelp(cx: ScopeContext): void {
    this.clearTyping()
    this.scopeMenuOpen = false
    this.isHelpShown = !this.isHelpShown
    this.moved()
    cx.notify()
  }

  toggleCollapse(blockId: string, cx: ScopeContext): void {
    if (blockId === 'scoped-quiet') {
      this.toggleQuietStatus(cx)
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
    this.selectedKey = ids[nextIdx]!
    this.moved()
    cx.notify()
  }

  pickTab(tab: ShownTab, cx: ScopeContext): void {
    this.tab = tab
    this.scopeMenuOpen = false
    this.isHelpShown = false
    this.selectedKey = null
    this.clearTyping()
    this.moved()
    cx.notify()
  }

  handleButton(button: Button, cx: ScopeContext, hostActions?: HostActions): void {
    if (button.id === 'scoped-quiet-toggle') {
      this.toggleQuietStatus(cx)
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
    hostActions: HostActions & { leave: () => void },
    menuItems: readonly ScopeMenuItem[] = [],
  ): boolean {
    if (this.scopeMenuOpen && this.typing === null) {
      const move = scopeMenuMove(key, this.scopeMenuIndex, menuItems.length)
      if (move.is === 'close') this.closeScopeMenu(cx)
      else if (move.is === 'pick') this.selectScopeMenuItem(this.scopeMenuIndex, menuItems, cx)
      else if (move.is === 'step') {
        this.scopeMenuIndex = move.index
        cx.notify()
      }
      return true
    }
    if (this.typing === null && !this.isHelpShown && key === 's' && menuItems.length > 0) {
      this.toggleScopeMenu(cx, menuItems)
      return true
    }
    if (this.typing === null && (key === '?' || (this.isHelpShown && key === 'escape'))) {
      this.toggleHelp(cx)
      return true
    }
    const num = Number(key)
    if (this.typing === null && !this.isHelpShown && Number.isInteger(num) && num >= 1 && num <= 4) {
      const targetTab = shownTabs()[num - 1]?.id
      if (targetTab) {
        this.pickTab(targetTab, cx)
        return true
      }
    }
    const move = keyMove(key, tabs, blocks, this.typing, this.isHelpShown)
    if (move === null) return false
    if (move.is === 'leave') {
      hostActions.leave()
      return true
    }
    if (move.is === 'press') {
      this.handleButton(move.button, cx, hostActions)
      return true
    }
    const ev = move.event
    if (ev.type === 'close-field') {
      this.closeField(ev.isDiscard, cx)
      return true
    }
    if (ev.type === 'show-tab') {
      this.pickTab(ev.tab, cx)
      return true
    }
    if (ev.type === 'step') {
      this.stepRow(ev.ids, ev.by, cx)
      return true
    }
    if (ev.type === 'collapse') {
      this.toggleCollapse(ev.id, cx)
      return true
    }
    return false
  }

  viewFor(
    followedAddress: string | null,
    now: number,
  ): { scoped: ScopedView; bar: ScopeBarModel; focusedKey: SessionKey | null } {
    const { summaries, degraded, unread } = this.provider.list(now)
    const focusedKey = this.provider.sessionKeyForTerminal(followedAddress)
    const followedName = focusedKey ? (this.provider.entryOf(focusedKey)?.name ?? null) : null
    const scoped = buildScopedView({
      summaries,
      scope: toCoreScope(this.scope, focusedKey),
      degradedSources: degraded,
      unreadSessionKeys: unread,
      mode: 'desktop',
      focusedSessionKey: focusedKey,
    })
    const activeTotal = summaries.filter(s => s.state !== 'ended').length
    const bar = scopeChipsOf(scoped, this.scope, followedName, focusedKey, activeTotal)
    return { scoped, bar, focusedKey }
  }

  /** `wakeAt` is when the look draws again for its own state, as Resume all's result ending. */
  draw(
    followedAddress: string | null,
    now: number,
  ): ScopedDrawResult & { bar: ScopeBarModel; view: ScopedView; wakeAt: number | null } {
    const { scoped, bar } = this.viewFor(followedAddress, now)
    let result = this.drawScreen(scoped, now)
    const rowIds = result.blocks.filter(isSelectableRow).map(b => b.id)
    const isSelectedGone =
      this.selectedKey !== null && !rowIds.includes(this.selectedKey) && this.drawnRowIds.includes(this.selectedKey)
    if (isSelectedGone && this.selectedKey !== null) {
      this.selectedKey = rowAfterClose(
        this.drawnRowIds.map(id => ({ id, isWaiting: rowIds.includes(id) })),
        this.selectedKey,
      )
      result = this.drawScreen(scoped, now)
    }
    this.drawnRowIds = result.blocks.filter(isSelectableRow).map(b => b.id)
    if (result.selectedKey !== null) this.selectedKey = result.selectedKey
    this.actions = result.actions
    this.replyTargets = result.replyTargets
    const wakeAt = this.resumeAll.drew(result.resumeAll?.offered ?? null, result.resumeAll?.isResultShown ?? false, now)
    return { ...result, bar, view: scoped, wakeAt }
  }

  private drawScreen(scoped: ScopedView, now: number): ScopedDrawResult {
    return drawScopedScreen({
      view: scoped,
      tab: this.tab,
      selectedKey: this.selectedKey,
      collapsedRows: this.collapsedRows,
      showQuietStatus: this.showQuietStatus,
      pressErrors: this.pressErrors,
      localResults: new Map([...this.localResults].filter(([, r]) => r.state !== 'done' || now - r.at < SETTLED_MS)),
      typing: this.typing,
      drafts: this.drafts,
      now,
      lookup: key => this.provider.entryOf(key),
      resumeAll: this.resumeAll.drawInput(key => this.provider.entryOf(key), this.pressErrors),
    })
  }
}
