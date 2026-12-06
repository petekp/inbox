import type { SessionKey } from '../../core/domain/session-tree'
import { buildScopedView, type ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import type { Button } from './blocks'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult } from './draw-scoped'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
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
 * Coordinates multi-session `PaneScope`, background `HerdrProvider` refreshes, inline Status ask
 * expansion, and scoped press dispatch without keeping timers during `herdr-app check`.
 */
export class ScopeController {
  scope: PaneScope = { kind: 'follow' }
  readonly provider: HerdrProvider
  tab: ShownTab = 'needsYou'
  selectedKey: string | null = null
  readonly expandedStatusAsks = new Set<string>()
  private actions = new Map<string, ScopedActionTarget>()
  private initialized = false
  private pollStarted = false
  private isScreenVisible: () => boolean = () => true
  private pressSeq = 1

  constructor(placeOn: (machine: string | null, labelledHome?: string | null) => Place) {
    this.provider = new HerdrProvider(placeOn)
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
        if (!this.isPinned() && !this.isScreenVisible()) return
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
    cx.notify()
  }

  selectRow(blockId: string, cx: ScopeContext): void {
    this.selectedKey = blockId
    cx.notify()
  }

  pickTab(tab: ShownTab, cx: ScopeContext): void {
    this.tab = tab
    this.selectedKey = null
    cx.notify()
  }

  handleButton(button: Button, cx: ScopeContext): void {
    if (button.does.is === 'view' && 'showAsk' in button.does.change) {
      const key = button.does.change.showAsk
      if (this.expandedStatusAsks.has(key)) this.expandedStatusAsks.delete(key)
      else this.expandedStatusAsks.add(key)
      cx.notify()
      return
    }
    const target = this.actions.get(button.id)
    if (!target) return
    const uiPressId = this.pressSeq++
    cx.spawn(async runCx => {
      await this.provider.apply(target.sessionKey, target.press, {
        preconditions: target.preconditions,
        label: target.label,
        uiPressId,
        now: Date.now(),
      })
      const changed = await this.provider.refresh(ms => runCx.sleep(ms), false, Date.now())
      if (changed) runCx.notify()
    })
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
      now,
      lookup: key => this.provider.entryOf(key),
    })
    this.actions = result.actions
    return { ...result, bar, view: scoped }
  }
}
