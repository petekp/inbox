import type { SessionKey } from '../../core/domain/session-tree'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { SessionView } from '../../core/view/session-view'
import type { ShownPress } from '../../core/view/shown-press'
import type { ShownTab } from '../../core/view/tabs'
import { keptUiStates } from '../../core/view/ui-controller'
import { closed, opened } from '../../core/view/ui-controller-tabs'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiCommand, UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { CollapseSaves } from './collapse'
import { HERDR_LOOK, applyEvents, hostFactsOf, isLookMove, isPressOnly } from './controller'
import type { CachedSession } from './cached-session'
import { checkOuts, sendPress, type LookContext, type PressPane, type PressedButton } from './look-presses'
import type { PressQueue } from './press-queue'
import { builtView } from './provider-summary'
import type { HeldRead, Unreachable } from './reads'
import { ViewCache, type Shown } from './view-cache'
import type { HomeKey } from './session-homes'
import { SCROLLED_SESSIONS } from './list-places'
import { scheduleWake } from './wake'

type Timer = { cancel(): void }
type Read = Extract<ReadSession, { is: 'read' }>

/** What a page uses of the pane, which draws one page at a time. */
export interface PagePane extends PressPane {
  collapses: CollapseSaves
  /** The queue of a page with no session, which sends nothing. */
  readonly idleQueue: PressQueue
  /** Whether `page` is on top in the last finished draw, or in the draw to come. */
  isCurrent(page: SessionPage): boolean
  /** Runs before a move of the person's changes `page`. */
  moving(page: SessionPage, now: number): void
  /** Runs once `page` took a read, before its controller hears of it. */
  tookRead(page: SessionPage, now: number): void
  /** Runs once the person's events changed `page`, before their commands. `isPress` says they only pressed a button. */
  applied(page: SessionPage, isPress: boolean, now: number): void
  /** Scrolls `tab` of `page` to its top. */
  startOver(page: SessionPage, tab: ShownTab): void
  /** Reads session `key`. With `isCheck`, an unchanged file changes nothing. */
  read(key: SessionKey, cx: LookContext, isCheck: boolean): void
}

/**
 * One session's own page: the shared controller's state for it, over the session as the provider holds it. Everything
 * it reads and sends goes to its own session, whichever page the pane shows by then. A page with no `entry` stands for
 * a terminal with no session, and has only its tab and Help.
 */
export class SessionPage {
  /** The last read the controller heard, which the page draws. */
  read: HeldRead | null = null
  /** The last read the controller heard and has a view of. Herdr can cut off either. */
  private heardRead: HeldRead | null = null
  /** The presses drawn applied when the controller last heard a read. */
  private shownRead: readonly ShownPress[] = []
  /** Whether the session runs others, whose rows its tabs hold too. */
  private runsOthers = false
  /** Whether the page's tab is chosen, so only the person's pick changes it. See `settleTab`. */
  isTabSettled = false
  /** Whether the controller has heard a read since the pane came to the page. */
  private isOpened = false
  /** Whether the person came back to the page, rather than opened it. */
  private isReturn = false
  /** The next read for the presses still out, and the controller's next wake. */
  outTimer: Timer | null = null
  /** The row or PR the controller moved to, until a draw shows its tab. */
  revealed: { tab: ShownTab; id: string } | null = null
  wake: { at: number; isRead: boolean; timer: Timer } | null = null
  readonly viewCache = new ViewCache(() => {
    const read = this.comingRead ?? this.readSession
    return read && this.shownFor(read)
  })
  /**
   * A read the page takes once its view is built, or null. Until then the page shows the read before it, though the
   * queue may have let go of the presses this read answers. So no view is built of the read before it.
   */
  private comingRead: Read | null = null

  constructor(
    public entry: CachedSession | null,
    private readonly pane: PagePane,
    public ui: UiState = freshUi(HERDR_LOOK),
    /** When the pane last came to the page, or left it. */
    public shownAt = Date.now(),
  ) {}

  get key(): SessionKey | null {
    return this.entry?.sessionKey ?? null
  }

  /** Names the page: its session, under the app home it is read from. */
  get homeKey(): HomeKey | null {
    return this.entry?.homeKey ?? null
  }

  /** The machine the session's host runs on, null for this computer. */
  get machine(): string | null {
    return this.entry?.machine ?? null
  }

  get unreachable(): Unreachable | null {
    return this.entry?.held.unreachable ?? null
  }

  get queue(): PressQueue {
    return this.entry?.queue ?? this.pane.idleQueue
  }

  get readSession(): Read | null {
    return this.read?.is === 'read' ? this.read : null
  }

  /** The session's view at `now`, with the rows and notes the controller holds, or null before a read. */
  viewAt(now: number): SessionView | null {
    return this.viewCache.at(now)
  }

  /**
   * Opens the page on Status once the session is known to run others. The page of one that runs none keeps the
   * controller's tab: that is settled once every session was read, or once the person types or moves on the page.
   */
  settleTab(runsOthers: boolean, isEveryRead: boolean): void {
    const { ui } = this
    if (runsOthers !== this.runsOthers) {
      this.runsOthers = runsOthers
      this.ui = { ...ui, host: { ...ui.host, keepsTab: runsOthers } }
    }
    if (this.isTabSettled) return
    if (runsOthers && ui.typing === null)
      this.ui = { ...this.ui, tab: 'overview', isOpening: false, opensOnAsks: false }
    this.isTabSettled = runsOthers || isEveryRead || ui.typing !== null
  }

  isCurrent(): boolean {
    return this.pane.isCurrent(this)
  }

  /**
   * Brings the page into view. It shows what the provider holds of the session at once, with the view built for the lists
   * of several sessions. A page that holds a row, such as one with a draft, needs a view of its own, and shows as it was until
   * `prepareForStep` has built that. A page whose file did not change while All covered it still hears of the
   * presses that ended meanwhile. A page the person comes back to keeps the tab they left, where a page they open can
   * move to Asks.
   */
  enter(cx: LookContext, isBack = false): void {
    this.isReturn = isBack
    if (this.entry === null) return
    const now = Date.now()
    const { read } = this.entry.held
    const isHeard = this.isOpened && read === this.heardRead
    if (read?.is === 'read' && !isHeard) {
      const ui = this.isOpened ? this.ui : this.openedUi()
      const view = this.adopted(read, ui, now)
      if (view !== null) {
        this.ui = ui
        this.hear(read, cx, view)
        this.heardRead = read
      } else cx.timer.after(0, cx => this.isCurrent() && this.took(cx))
    } else if (isHeard) cx.timer.after(0, cx => this.isCurrent() && this.hearPresses(cx))
    else this.read = read
    this.load(cx, true)
  }

  /** The view the store built for `read`, kept as the page's own, or null when the page needs one of its own. */
  private adopted(read: Read, ui: UiState, now: number): SessionView | null {
    const { entry, queue, machine } = this
    const view = entry && builtView(entry, read, queue.shown)
    return view && this.viewCache.adopt({ read, ui, shown: queue.shown, machine }, view, now) ? view : null
  }

  private openedUi(): UiState {
    const ui = opened(this.ui, this.shownAt)
    return this.isReturn || this.runsOthers ? { ...ui, isOpening: false, opensOnAsks: false } : ui
  }

  /** Stops the page's timers and closes what is open on it. Its drafts and presses stay. */
  leave(now: number): void {
    this.ui = closed(this.ui)
    this.shownAt = now
    this.isOpened = false
    this.outTimer?.cancel()
    this.outTimer = null
    this.wake?.timer.cancel()
    this.wake = null
    this.viewCache.rest()
    this.comingRead = null
  }

  private shownFor(read: Read): NonNullable<Shown> {
    const { ui, queue, machine } = this
    return { read, ui, shown: queue.shown, machine }
  }

  /**
   * Takes what the provider holds of the session, once a read changed it, and draws. A page that needs a view of its own
   * takes the read in `prepareForStep`.
   */
  took(cx: LookContext): void {
    const held = this.entry?.held.read ?? null
    const isNew = held !== this.heardRead || !this.isOpened
    if (isNew && held?.is === 'read') {
      if (!this.isOpened) this.ui = this.openedUi()
      const view = this.adopted(held, this.ui, Date.now())
      if (view === null) this.comingRead = held
      else this.take(held, view, cx)
    } else {
      this.comingRead = null
      this.read = held
      this.pane.tookRead(this, Date.now())
    }
    cx.notify()
  }

  private hostFacts(read: Read): UiState['host'] {
    return { ...hostFactsOf(read), keepsTab: this.runsOthers }
  }

  private take(read: Read, view: SessionView, cx: LookContext): void {
    this.hear(read, cx, view)
    this.viewCache.prepare(cx)
    this.heardRead = read
    this.comingRead = null
  }

  /**
   * Runs one part of what the page needs before a step draws it: a build of its view, or its controller hearing of a new
   * read or press. Gives whether there was one.
   */
  prepareForStep(cx: LookContext): boolean {
    if (this.viewCache.buildPart(cx)) return true
    return this.comingRead === null ? this.hearShown(cx) : this.takeComing(cx)
  }

  /** Takes the read that waits, once its view is built. Gives whether it did. */
  private takeComing(cx: LookContext): boolean {
    const read = this.comingRead
    const view = read && this.viewCache.keptView(this.shownFor(read))
    if (read === null || view === null) return false
    this.take(read, view, cx)

    return true
  }

  /** Takes the read that waits for a step within this call, unless Herdr cut off the last build of a view. */
  private takeComingNow(cx: LookContext): void {
    if (this.comingRead === null) return
    this.viewAt(Date.now())
    this.takeComing(cx)
  }

  private hear(read: Read, cx: LookContext, view?: SessionView): void {
    this.isOpened = true
    this.read = read
    this.pane.tookRead(this, Date.now())
    this.advance([{ type: 'read', host: this.hostFacts(read) }], cx, null, view)
  }

  /** Gives the controller how its presses went, once a read checked them, and draws. */
  settled(cx: LookContext): void {
    this.hearPresses(cx)
    checkOuts(this, this.queue, cx)
  }

  /** Gives the controller how the presses that ended since the last call went, and draws. */
  hearPresses(cx: LookContext): void {
    if (this.queue.holdsEnded('session')) this.takeComingNow(cx)
    if (this.hearEnds(cx)) this.viewCache.prepare(cx)
    cx.notify()
  }

  load(cx: LookContext, isCheck = false): void {
    if (this.key !== null) this.pane.read(this.key, cx, isCheck)
  }

  /**
   * Runs `events` through the shared controller, as `advance` does, and draws when they changed what is drawn. It
   * hears of the presses that ended first, since the controller drops a press it takes for a repeat of one still out.
   */
  apply(events: UiEvent[], cx: LookContext, from: PressedButton | null = null): void {
    this.takeComingNow(cx)
    const isEndHeard = this.hearEnds(cx) || this.hearShown(cx)
    const isDrawn = this.advance(events, cx, from) || isEndHeard
    if (this.isCurrent()) this.viewCache.prepare(cx)
    if (isDrawn) cx.notify()
  }

  /**
   * Runs `events` through the shared controller, then its commands, then the answers of presses that ended. Gives
   * whether that changed what is drawn: list use and typing do so only when their commands do. An event from a button
   * drawn before the pane left the page runs here too, so its press goes to this page's session.
   */
  private advance(events: UiEvent[], cx: LookContext, from: PressedButton | null = null, given?: SessionView): boolean {
    const now = Date.now()
    const view = given ?? this.viewAt(now)
    if (view === null) return false
    const isMove = events.some(isLookMove)
    if (events.some(e => e.type === 'read')) this.shownRead = this.queue.shown
    if (isMove) {
      this.isTabSettled = true
      this.pane.moving(this, now)
    }
    const applied = applyEvents(this.ui, view, events, now)
    this.ui = applied.ui
    if (isMove) this.pane.applied(this, events.every(isPressOnly), now)
    for (const c of applied.commands) this.run(c, from, cx)
    if (this.isCurrent()) scheduleWake(this, applied.nextWakeAt, view, cx)
    else this.ui = closed(this.ui)
    const isDrawn = !events.every(e => e.type === 'list-input' || e.type === 'edit-draft')

    return this.hearEnds(cx) || this.isShownNew || isDrawn
  }

  /** Whether the presses the look draws applied changed since the controller last heard a read. */
  private get isShownNew(): boolean {
    return this.readSession !== null && this.shownRead !== this.queue.shown
  }

  /** Gives the controller a read when the presses the look draws applied changed, as their host's publish would. */
  private hearShown(cx: LookContext): boolean {
    const read = this.readSession
    if (read === null || !this.isShownNew) return false
    this.advance([{ type: 'read', host: this.hostFacts(read) }], cx)
    return true
  }

  /** Gets the view before it takes the ends, since Herdr can cut off a view build and the taken ends would be lost. */
  private hearEnds(cx: LookContext): boolean {
    if (this.readSession === null || !this.queue.holdsEnded('session')) return false
    const view = this.viewAt(Date.now())
    if (view === null) return false
    this.advance(
      this.queue.takeEnded('session').map(e => ({ type: 'press-settled', pressId: e.uiPressId, outcome: e.outcome })),
      cx,
      null,
      view,
    )
    return true
  }

  run(c: UiCommand, from: PressedButton | null, cx: LookContext): void {
    if (c.kind === 'press') sendPress(this, this.pane, c, from, cx)
    else if (c.kind === 'save-collapse') this.saveCollapse(c.id, c.isCollapsed, cx)
    else if (c.kind === 'read') this.load(cx)
    else if (c.kind === 'reveal') this.revealed = { tab: c.tab, id: c.id }
    else if (c.kind === 'tab-shown' && c.startsOver && this.isCurrent()) this.pane.startOver(this, c.tab)
  }

  /** Runs once a finished draw showed `revealed`. A move since that draw was worked out waits for the next. */
  tookRevealed(revealed: SessionPage['revealed']): void {
    if (this.revealed === revealed) this.revealed = null
  }

  private saveCollapse(row: string, isCollapsed: boolean, cx: LookContext): void {
    const read = this.readSession
    if (this.entry === null || read === null) return
    const { place, sessionKey, sessionId } = this.entry
    const to = { appHome: place.appHome(), sessionId }
    this.pane.collapses.save({ io: place.io, sessionKey, to, read, row, collapse: { isCollapsed, at: Date.now() } }, cx)
  }
}

/**
 * The pages the pane keeps at a draw: those in `recent`, which are the one it shows and the one it left last, the last
 * few it showed, which back returns to as they were, those holding a draft or a sent reply, and those with a press still
 * out, whose answer the page's press ids match. A press whose session is not listed keeps its page only until the press expires.
 */
export function keptPages(
  pages: ReadonlyMap<HomeKey, SessionPage>,
  recent: readonly SessionPage[],
  isListed: (page: SessionPage) => boolean,
): Map<HomeKey, SessionPage> {
  const worthKeeping = keptUiStates(Object.fromEntries(pages), null)
  const lastShown = [...pages.values()]
    .filter(isListed)
    .sort((a, b) => b.shownAt - a.shownAt)
    .slice(0, SCROLLED_SESSIONS)
  const awaitsPress = (p: SessionPage) => (isListed(p) ? p.queue.holdsPresses('session') : p.queue.holdsLivePress())

  return new Map(
    [...pages].filter(
      ([key, p]) => recent.includes(p) || lastShown.includes(p) || key in worthKeeping || awaitsPress(p),
    ),
  )
}
