import type { SessionKey } from '../../core/domain/session-tree'
import type { ReadHooks } from './entry-reads'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
import type { Place } from './place'
import { ReadGate } from './reads'
import type { ScopeContext } from './scope-context'
import type { HomeKey } from './session-homes'
import type { SessionStore } from './session-store'
import { ScopedList, type ListHost } from './scoped-list'

const SCOPED_REFRESH_MS = 3_000

/** The one key of `refreshes`: a refresh reads every session. */
const EVERY_SESSION = 'every-session'

/** What the look does as a list changes, and as its sessions are read in the task of `cx`. */
type ScopeHooks = Partial<Pick<ListHost, 'onField' | 'onMoved' | 'onRefused'>> & {
  readHooks?(cx: ScopeContext): ReadHooks
  /** Whether the look keeps the page of a session, by its home key. */
  hasPage?(homeKey: HomeKey): boolean
  /** The sessions every pane in the app draws. */
  store?: SessionStore
}

/** The sessions Herdr lists, reread every 3 seconds, and the All and Group lists that show them. */
export class ScopeController implements ListHost {
  readonly provider: HerdrProvider
  readonly presses = { nextId: 1 }
  readonly all = new ScopedList(this)
  private readonly groups = new Map<SessionKey, ScopedList>()
  private pollStarted = false
  private readonly refreshes = new ReadGate()
  /** What to run once the next refresh to begin ends. */
  private readonly waiting: ((begunAt: number) => void)[] = []

  constructor(
    placeOn: (machine: string | null, labelledHome?: string | null) => Place,
    private readonly hooks: ScopeHooks = {},
  ) {
    this.provider = new HerdrProvider(placeOn, hooks.hasPage, hooks.store)
  }

  init(isChecking: boolean, isVisible: () => boolean, cx: ScopeContext): void {
    if (isChecking || this.pollStarted) return
    this.pollStarted = true
    cx.timer.every(SCOPED_REFRESH_MS, tickCx => {
      if (isVisible()) this.refresh(tickCx)
      else for (const list of this.lists) list.rest()
    })
  }

  /** The list of the Group tab of session `rootKey`. */
  groupOf(rootKey: SessionKey): ScopedList {
    const list = this.groups.get(rootKey) ?? new ScopedList(this)
    this.groups.set(rootKey, list)
    return list
  }

  onField(isMove: boolean): void {
    this.hooks.onField?.(isMove)
  }

  onMoved(isPress: boolean): void {
    this.hooks.onMoved?.(isPress)
  }

  onRefused(blockId: string, reason: string): void {
    this.hooks.onRefused?.(blockId, reason)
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

  /** Herdr can refuse a task. A later tick can retry the same read. `ended` runs once a read begun after the call ends. */
  refresh(cx: ScopeContext, ended?: (begunAt: number) => void): void {
    if (ended) this.waiting.push(ended)
    this.refreshes.run(EVERY_SESSION, true, cx, async runCx => {
      const waiting = this.waiting.splice(0)
      const begunAt = Date.now()
      await this.readAll(runCx)
      if (this.settleReplies()) runCx.notify()
      for (const ended of waiting) ended(begunAt)
    })
  }

  private readAll(cx: ScopeContext): Promise<boolean> {
    return this.provider.refresh(cx, true, Date.now(), this.hooks.readHooks?.(cx) ?? { changed: () => cx.notify() })
  }

  async readAfterPress(cx: ScopeContext): Promise<void> {
    await this.readAll(cx)
    this.settleReplies()
    cx.notify()
  }

  private get lists(): ScopedList[] {
    return [this.all, ...this.groups.values()]
  }

  private settleReplies(): boolean {
    const changes = this.lists.map(list => list.settleReplies())
    return changes.includes(true)
  }
}
