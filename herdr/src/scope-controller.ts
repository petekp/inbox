import { resolveScope, type Scope, type SessionKey, type SessionTree } from '../../core/domain/session-tree'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import type { CachedSession } from './cached-session'
import type { ReadHooks } from './entry-reads'
import { GoToAsk } from './go-to-ask'
import { HerdrProvider, type HerdrTerminalRecord } from './herdr-provider'
import type { Place } from './place'
import { PutAwayRows, type SharedValues } from './put-away'
import type { PointPictures } from './point-pictures'
import { ReadRound } from './read-round'
import { ReadGate } from './reads'
import type { ScopeContext } from './scope-context'
import type { HomeKey } from './session-homes'
import type { SessionStore } from './session-store'
import type { SessionPage } from './session-page'
import type { ListHost } from './list-host'
import { ResultPictures } from './result-pictures'
import { ScopedList } from './scoped-list'
import { SpaceIcons, type IconIo } from './space-icons'
import { TypedSaves } from './typed-saves'

const SCOPED_REFRESH_MS = 3_000

/** The one key of `refreshes`: a refresh reads every session. */
const EVERY_SESSION = 'every-session'

/** A page's lists of several sessions' rows, with the sessions Herdr lists. */
type ListPages = Record<'shown' | 'under', { list: ScopedList; scope: Scope } | null> & {
  sessions: { tree: SessionTree }
}

/** What the look does as a list changes, and as its sessions are read in the task of `cx`. */
type ScopeHooks = Partial<Pick<ListHost, 'onField' | 'onMoved' | 'onRefused'>> & {
  readHooks?(cx: ScopeContext): ReadHooks
  /** Whether the look keeps the page of a session, by its home key. */
  hasPage?(homeKey: HomeKey): boolean
  /** The sessions every pane in the app draws. */
  store?: SessionStore
  /** The app's values that every pane shares. */
  app?: SharedValues
  /** How the look reads the pictures of the projects. */
  iconIo?: IconIo
  /** The copies of the pictures the look draws. */
  pictures?: PointPictures
  /** The session pages the pane keeps. */
  pages?(): Iterable<SessionPage>
}

/** The sessions Herdr lists, reread every 3 seconds, and the lists that show them: All's, and one for each session's page. */
export class ScopeController implements ListHost {
  readonly provider: HerdrProvider
  readonly presses = { nextId: 1 }
  readonly putAway: PutAwayRows
  readonly icons: SpaceIcons
  /** The pictures of what met goals made. */
  readonly results: ResultPictures
  readonly goToAsk: GoToAsk
  readonly all = new ScopedList(this)
  private readonly runs = new Map<SessionKey, ScopedList>()
  private pollStarted = false
  private readonly refreshes = new ReadGate()
  /** What saves the words typed in the pane, or null when the look saves none. */
  readonly typed: TypedSaves | null

  constructor(
    placeOn: (machine: string | null, labelledHome?: string | null) => Place,
    private readonly hooks: ScopeHooks = {},
  ) {
    this.provider = new HerdrProvider(placeOn, hooks.hasPage, hooks.store)
    this.putAway = new PutAwayRows(hooks.app ?? {})
    this.icons = new SpaceIcons(hooks.app ?? {}, hooks.iconIo ?? null)
    this.results = new ResultPictures(hooks.pictures ?? null)
    this.goToAsk = new GoToAsk(hooks.app ?? {})
    const pane = {
      provider: this.provider,
      lists: () => this.lists,
      pages: () => hooks.pages?.() ?? [],
      nextPressId: () => this.presses.nextId++,
    }
    this.typed = hooks.store?.typed ? new TypedSaves(pane, hooks.store.typed) : null
  }

  init(isChecking: boolean, isVisible: () => boolean, cx: ScopeContext): void {
    if (isChecking || this.pollStarted) return
    this.pollStarted = true
    let wasVisible = false
    cx.timer.every(SCOPED_REFRESH_MS, tickCx => {
      const isShown = isVisible()
      // Once more after the pane is hidden, for what changed between the last read and then.
      if (isShown || wasVisible) this.refresh(tickCx)
      if (!isShown) for (const list of this.lists) list.rest()
      wasVisible = isShown
    })
    cx.timer.every(TYPED_SAVE_MS, saveCx => {
      this.typed?.save(saveCx)
      this.provider.store.same.save(saveCx)
    })
  }

  /** The rows of other sessions on the page of session `rootKey`. */
  runBy(rootKey: SessionKey): ScopedList {
    const list = this.runs.get(rootKey) ?? new ScopedList(this)
    this.runs.set(rootKey, list)
    return list
  }

  dropClosed(pages: ReadonlySet<SessionKey | null>): void {
    for (const [key, list] of this.runs) {
      if (pages.has(key) || this.provider.entryOf(key)) continue
      const inUse = list.typing !== null || list.drafts.size > 0 || list.sentReplies.hasPending()
      if (!inUse) {
        list.settled.leave()
        this.runs.delete(key)
      }
    }
  }

  /** The lists that `pages` show, and the sessions whose rows each draws. A session's page draws its own itself. */
  private shownOn({ shown, under, sessions }: ListPages): { list: ScopedList; entries: CachedSession[] }[] {
    return [shown, under].flatMap(rows => {
      if (rows === null) return []
      const { list, scope } = rows
      const ownKey = scope.kind === 'fleet' ? scope.rootKey : null
      const keys = resolveScope(sessions.tree, scope).flatMap(s => (s.sessionKey === ownKey ? [] : [s.sessionKey]))
      const every = new Set([...keys, ...list.drawn.projects.rows.map(r => r.sessionKey)])
      return [{ list, entries: [...every].flatMap(key => this.provider.entryOf(key) ?? []) }]
    })
  }

  /** Runs one part of the work that the lists on `pages` need before their next draw. Gives whether it ran one. */
  preparePart(pages: ListPages & { page?: SessionPage }, cx: ScopeContext): boolean {
    if (pages.page !== undefined) this.results.check(pages.page, cx, Date.now())
    if (this.provider.summarizePressed()) return true
    const shown = this.shownOn(pages)
    for (const list of this.lists) if (!shown.some(s => s.list === list)) list.settled.leave()

    return shown.some(({ list, entries }) => list.settled.buildPart(entries, cx))
  }

  async saveTyped(key: SessionKey, cx: ScopeContext): Promise<void> {
    const entry = this.provider.entryOf(key)
    if (entry !== undefined) await this.typed?.saveBeforeSend(entry, cx)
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
    if (isChecking) return
    if (dirty.length > 0) this.refresh(cx)
    this.icons.check(cx, now)
  }

  /** Herdr can refuse a task. A later tick can retry the same read. */
  refresh(cx: ScopeContext): void {
    this.refreshes.run(EVERY_SESSION, true, cx, runCx => this.readAll(runCx, false))
  }

  readAfterPress(cx: ScopeContext): Promise<void> {
    return this.readAll(cx, true)
  }

  /** Reads every session in one round, and draws what changed, also when a read fails. The end of a press always draws. */
  private async readAll(cx: ScopeContext, isAfterPress: boolean): Promise<void> {
    const round = new ReadRound(cx)
    const hooks = this.hooks.readHooks?.(cx) ?? {}
    const { same } = this.provider.store
    const changed = () => {
      same.compare(this.provider, Date.now())
      hooks.changeWaits?.()
      round.changed()
    }
    try {
      if (same.isWaiting) await same.read()
      await this.provider.refresh(cx, true, Date.now(), { ...hooks, changed })
      const hasNewRows = same.compare(this.provider, Date.now())
      if (this.settleReplies() || hasNewRows || isAfterPress) round.changed()
    } finally {
      round.draw()
    }
  }

  private get lists(): ScopedList[] {
    return [this.all, ...this.runs.values()]
  }

  private settleReplies(): boolean {
    const changes = this.lists.map(list => list.settleReplies())
    return changes.includes(true)
  }
}
