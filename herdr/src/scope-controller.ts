import type { SessionKey } from '../../core/domain/session-tree'
import { buildScopedView, type ScopedView } from '../../core/view/scoped-view'
import { pressRowId } from '../../core/view/pr-press'
import { shownTabs, type ShownTab } from '../../core/view/tabs'
import type { Block, Button } from './blocks'
import type { TabCell } from './draw'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult } from './draw-scoped'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
import { keyMove } from './keys'
import type { Place } from './place'
import { initialPaneScope, isPinnedScope, scopeChipsOf, toCoreScope, type PaneScope, type ScopeBarModel } from './scope'

type ScopeContext = {
  notify(): void
  sleep(ms: number): Promise<unknown>
  spawn(body: (cx: ScopeContext) => Promise<void>): unknown
  timer: { every(ms: number, fn: (cx: ScopeContext) => void): unknown }
}

const SCOPED_REFRESH_MS = 3_000

/**
 * Coordinates multi-session `PaneScope`, background `HerdrProvider` refreshes, keyboard/collapse state,
 * inline Status ask expansion, and scoped press dispatch without keeping timers during `herdr-app check`.
 */
export class ScopeController {
  scope: PaneScope = { kind: 'follow' }
  readonly provider: HerdrProvider
  tab: ShownTab = 'needsYou'
  selectedKey: string | null = null
  isHelpShown = false
  readonly expandedStatusAsks = new Set<string>()
  readonly collapsedRows = new Set<string>()
  readonly pressErrors = new Map<string, string>()
  private actions = new Map<string, ScopedActionTarget>()
  private initialized = false
  private pollStarted = false
  private isScreenVisible: () => boolean = () => true
  private pressSeq = 1
  private onPin?: () => void
  private onMoved?: () => void

  constructor(
    placeOn: (machine: string | null, labelledHome?: string | null) => Place,
    hooks?: { onPin?: () => void; onMoved?: () => void },
  ) {
    this.provider = new HerdrProvider(placeOn)
    this.onPin = hooks?.onPin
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
        if (!this.isScreenVisible()) return
        tickCx.spawn(async runCx => {
          const changed = await this.provider.refresh(ms => runCx.sleep(ms), true, Date.now())
          if (changed) runCx.notify()
        })
      })
    }
  }

  isPinned(): boolean {
    return isPinnedScope(this.scope)
  }

  syncTerminals(
    rawTerminals: readonly HerdrTerminalRecord[],
    isChecking: boolean,
    cx: ScopeContext,
    now = Date.now(),
  ): void {
    const dirty = this.provider.syncTerminals(rawTerminals, now)
    if (dirty.length > 0 && !isChecking) {
      cx.spawn(async runCx => {
        const changed = await this.provider.refresh(ms => runCx.sleep(ms), true, Date.now())
        if (changed) runCx.notify()
      })
    }
  }

  setScope(next: PaneScope, cx: ScopeContext): void {
    this.scope = next
    this.selectedKey = null
    this.isHelpShown = false
    this.onMoved?.()
    if (isPinnedScope(next)) this.onPin?.()
    cx.notify()
    if (!this.isPinned()) return
    cx.spawn(async runCx => {
      const changed = await this.provider.refresh(ms => runCx.sleep(ms), true, Date.now())
      if (changed) runCx.notify()
    })
  }

  jumpAllAsks(cx: ScopeContext): void {
    this.scope = { kind: 'all' }
    this.tab = 'needsYou'
    this.selectedKey = null
    this.isHelpShown = false
    this.onMoved?.()
    this.onPin?.()
    cx.notify()
    cx.spawn(async runCx => {
      const changed = await this.provider.refresh(ms => runCx.sleep(ms), true, Date.now())
      if (changed) runCx.notify()
    })
  }

  toggleHelp(cx: ScopeContext): void {
    this.isHelpShown = !this.isHelpShown
    this.onMoved?.()
    cx.notify()
  }

  toggleCollapse(blockId: string, cx: ScopeContext): void {
    this.onMoved?.()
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
    this.onMoved?.()
    this.collapsedRows.delete(blockId)
    this.selectedKey = blockId
    cx.notify()
  }

  stepRow(ids: readonly string[], by: 1 | -1, cx: ScopeContext): void {
    if (ids.length === 0) return
    const idx = this.selectedKey ? ids.indexOf(this.selectedKey) : -1
    const nextIdx = idx === -1 ? (by === 1 ? 0 : ids.length - 1) : (idx + by + ids.length) % ids.length
    this.selectedKey = ids[nextIdx]!
    this.onMoved?.()
    cx.notify()
  }

  pickTab(tab: ShownTab, cx: ScopeContext): void {
    this.tab = tab
    this.isHelpShown = false
    this.selectedKey = null
    this.onMoved?.()
    cx.notify()
  }

  handleButton(
    button: Button,
    cx: ScopeContext,
    hostActions?: { focusTerminal?: (terminal: string) => void; openUrl?: (url: string) => void },
  ): void {
    if (button.does.is === 'view' && ('toggleHelp' in button.does.change || 'isHelpShown' in button.does.change)) {
      this.toggleHelp(cx)
      return
    }
    if (button.does.is === 'view' && 'showAsk' in button.does.change) {
      const key = button.does.change.showAsk
      if (this.expandedStatusAsks.has(key)) this.expandedStatusAsks.delete(key)
      else this.expandedStatusAsks.add(key)
      this.onMoved?.()
      cx.notify()
      return
    }
    const target = this.actions.get(button.id)
    if (!target) return
    this.onMoved?.()
    if (target.focusTerminal) {
      hostActions?.focusTerminal?.(target.focusTerminal)
      cx.notify()
      return
    }
    if (target.openUrl) {
      hostActions?.openUrl?.(target.openUrl)
      cx.notify()
      return
    }
    if (!target.press) return
    const press = target.press
    const errorKey = `scoped:${target.sessionKey}/${pressRowId(press)}`
    this.pressErrors.delete(errorKey)
    const uiPressId = this.pressSeq++
    cx.notify()
    cx.spawn(async runCx => {
      const outcome = await this.provider.apply(target.sessionKey, press, {
        preconditions: target.preconditions,
        label: target.label,
        uiPressId,
        now: Date.now(),
      })
      if (outcome.is === 'not-taken' || outcome.is === 'unknown') {
        this.pressErrors.set(errorKey, outcome.reason)
      }
      await this.provider.refresh(ms => runCx.sleep(ms), false, Date.now())
      runCx.notify()
    })
  }

  handleKey(
    key: string,
    tabs: TabCell[],
    blocks: Block[],
    cx: ScopeContext,
    hostActions: {
      leave: () => void
      focusTerminal?: (terminal: string) => void
      openUrl?: (url: string) => void
    },
  ): boolean {
    if (key === '?' || (this.isHelpShown && key === 'escape')) {
      this.toggleHelp(cx)
      return true
    }
    const num = Number(key)
    if (!this.isHelpShown && Number.isInteger(num) && num >= 1 && num <= 4) {
      const targetTab = shownTabs()[num - 1]?.id
      if (targetTab) {
        this.pickTab(targetTab, cx)
        return true
      }
    }
    const move = keyMove(key, tabs, blocks, null, this.isHelpShown)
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
    const { summaries, degraded } = this.provider.list(now)
    const focusedKey = this.provider.sessionKeyForTerminal(followedAddress)
    const followedName = focusedKey ? (this.provider.entryOf(focusedKey)?.name ?? null) : null
    const scoped = buildScopedView({
      summaries,
      scope: toCoreScope(this.scope, focusedKey),
      degradedSources: degraded,
      mode: 'desktop',
      focusedSessionKey: focusedKey,
    })
    const activeTotal = summaries.filter(s => s.state !== 'ended').length
    const bar = scopeChipsOf(scoped, this.scope, followedName, focusedKey, activeTotal)
    return { scoped, bar, focusedKey }
  }

  draw(followedAddress: string | null, now: number): ScopedDrawResult & { bar: ScopeBarModel; view: ScopedView } {
    const { scoped, bar } = this.viewFor(followedAddress, now)
    const result = drawScopedScreen({
      view: scoped,
      tab: this.tab,
      selectedKey: this.selectedKey,
      expandedStatusAsks: this.expandedStatusAsks,
      collapsedRows: this.collapsedRows,
      pressErrors: this.pressErrors,
      now,
      lookup: key => this.provider.entryOf(key),
    })
    if (result.selectedKey !== null) this.selectedKey = result.selectedKey
    this.actions = result.actions
    return { ...result, bar, view: scoped }
  }
}
