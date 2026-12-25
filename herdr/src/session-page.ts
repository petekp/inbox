import type { SessionKey } from '../../core/domain/session-tree'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { SessionView } from '../../core/view/session-view'
import type { ShownPress } from '../../core/view/shown-press'
import type { ShownTab } from '../../core/view/tabs'
import { keptUiStates } from '../../core/view/ui-controller'
import { closed, opened, recordTabs } from '../../core/view/ui-controller-tabs'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiCommand, UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { CollapseSaves } from './collapse'
import { HERDR_LOOK, applyEvents, hostFactsOf, isLookMove, isPick, isPressOnly } from './controller'
import type { CachedSession } from './cached-session'
import { checkOuts, sendPress, timePress, type LookContext, type PressPane, type PressedButton } from './look-presses'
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
  /** Reads the session of a page the pane has just come to. */
  entered(page: SessionPage, cx: LookContext): void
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
  /** The view last built of the read on show. Another read may wait by then, or the queue have other presses. */
  private viewed: { read: Read; view: SessionView } | null = null
  /** Moves of the selection that count from where a press the controller has not heard of yet leads. */
  private waitingSteps: UiEvent[] = []
  /** The presses drawn applied when the controller last heard a read. */
  private shownRead: readonly ShownPress[] = []
  /**
   * Whether the page's Group tab is the one picked, over the tab the controller holds. Null until `settleGroup` decides
   * it.
   */
  isGroupPicked: boolean | null = null
  /** Whether the controller has heard a read since the pane came to the page. */
  private isOpened = false
  /** Whether the person came back to the page. */
  private isReturn = false
  /** The next read for the presses still out. */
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
   * queue may have let go of the presses this read answers. So no view is built of the read before it. A newer read waits
   * until a page is begun from a view whose build has begun, so files that keep landing cannot hold back every page. Once
   * a read answers a press, the page takes the newest one first, since a page of a read before it would draw the row as
   * if never pressed. Such a page still shows while a build Herdr cut off waits to be tried again.
   */
  private comingRead: Read | null = null
  /** The queue's `answered` when the page took the read on show, and when it picked `comingRead`. */
  private answered = { shown: 0, coming: 0 }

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

  /**
   * The view the person's events act on, or null before a read. It is the last one built of the read on show, so an
   * event builds none: a step builds the next.
   */
  get view(): SessionView | null {
    return this.viewed !== null && this.viewed.read === this.read ? this.viewed.view : null
  }

  /**
   * Opens the page on its Group tab once the session is known to run another, and on its own tabs once every session
   * was read and it runs none, or once the person types on them. After that only the person's pick changes tabs, and a
   * Group tab that went stays closed.
   */
  settleGroup(hasGroup: boolean, isEveryRead: boolean): void {
    const isTyping = this.ui.typing !== null
    if (this.isGroupPicked === null && (isTyping || (isEveryRead && !hasGroup))) this.isGroupPicked = false
    else if (this.isGroupPicked === null) this.isGroupPicked = hasGroup || null
    else if (!hasGroup) this.isGroupPicked = false
  }

  isCurrent(): boolean {
    return this.pane.isCurrent(this)
  }

  /**
   * Brings the page into view. It shows what the provider holds of the session at once, with the view built for the Group
   * and All pages. A page that holds a row, such as one with a draft, needs a view of its own, and shows as it was until
   * `prepareForStep` has built that. A page whose file did not change while Group or All covered it still hears of the
   * presses that ended meanwhile. A page the person comes back to keeps its tab, where one they open can move to Asks.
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
        this.takeNext(null)
      } else this.took(cx)
    } else if (isHeard) cx.timer.after(0, cx => this.isCurrent() && this.hearPresses(cx))
    else this.read = read
    this.pane.entered(this, cx)
  }

  /** The view the store built for `read`, kept as the page's own, or null when the page needs one of its own. */
  private adopted(read: Read, ui: UiState, now: number): SessionView | null {
    const { entry, queue, machine } = this
    const view = entry && builtView(entry, read, queue.shown)
    return view && this.viewCache.adopt({ read, ui, shown: queue.shown, machine }, view, now) ? view : null
  }

  private openedUi(): UiState {
    const ui = { ...opened(this.ui, this.shownAt), rowsSeen: this.ui.rowsSeen }
    return this.isReturn ? { ...ui, isOpening: false, opensOnAsks: false } : ui
  }

  /** Stops the page's timers and closes what is open on it. Its drafts and presses stay. */
  leave(now: number): void {
    this.ui = { ...closed(this.ui), isVisible: true }
    this.shownAt = now
    this.isOpened = false
    this.outTimer?.cancel()
    this.outTimer = null
    this.wake?.timer.cancel()
    this.wake = null
    this.viewCache.rest()
    this.comingRead = null
    this.waitingSteps = []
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
      if (view !== null) this.take(held, view, cx)
      else if (this.comingRead === null) this.takeNext(held)
    } else {
      this.takeNext(null)
      this.read = held
      this.pane.tookRead(this, Date.now())
    }
    cx.notify()
  }

  private take(read: Read, view: SessionView, cx: LookContext): void {
    this.hear(read, cx, view)
    this.viewCache.prepare(cx)
    this.heardRead = read
    this.answered.shown = this.answered.coming
    this.takeNext(this.newestRead === read ? null : this.newestRead)
  }

  /** Has the page take `read`, the newest one, next. With null the read on show is the newest. */
  private takeNext(read: Read | null): void {
    this.comingRead = read
    this.answered.coming = this.queue.answered
    if (read === null) this.answered.shown = this.queue.answered
  }

  private get newestRead(): Read | null {
    const read = this.entry?.held.read
    return read?.is === 'read' ? read : null
  }

  /** Moves on to the newest read, unless the view of the one before it is under way and no press was answered since. */
  private pickComing(): void {
    const read = this.comingRead
    if (read === null) return
    const isAnswered = this.answered.coming !== this.queue.answered
    if (isAnswered || !this.viewCache.hasBegun(this.shownFor(read))) this.takeNext(this.newestRead)
  }

  /**
   * Runs one part of what the page needs before a step draws it: a build of its view, or its controller hearing of a new
   * read or press. Gives whether there was one.
   */
  prepareForStep(cx: LookContext): boolean {
    const read = this.readSession
    const isAnswered = this.answered.shown !== this.queue.answered
    const isPageDue = this.comingRead !== null && !isAnswered && read !== null && this.viewCache.isUnusedOf(read)
    if (isPageDue) return this.runWaitingSteps(cx)
    this.pickComing()
    const isPressedOnly = read !== null && this.comingRead === null && this.isShownNew
    if (isPressedOnly) this.adopted(read, this.ui, Date.now())
    if (this.viewCache.buildPart(cx)) return true
    const isHeard = this.comingRead === null ? this.tookBuilt() && this.hearShown(cx) : this.takeComing(cx)
    return isHeard || this.runWaitingSteps(cx)
  }

  /** Takes the view built for the read on show and the presses drawn applied, unless its build waits. */
  private tookBuilt(): boolean {
    const read = this.readSession
    const view = read && this.viewCache.keptView(this.shownFor(read))
    if (read === null || view === null) return false
    this.viewed = { read, view }

    return true
  }

  private runWaitingSteps(cx: LookContext): boolean {
    if (this.waitingSteps.length === 0 || this.isShownNew) return false
    const steps = this.waitingSteps
    this.waitingSteps = []
    this.advance(steps, cx)

    return true
  }

  /** Takes the read that waits, once its view is built. Gives whether it did. */
  private takeComing(cx: LookContext): boolean {
    const read = this.comingRead
    const view = read && this.viewCache.keptView(this.shownFor(read))
    if (read === null || view === null) return false
    this.take(read, view, cx)

    return true
  }

  private hear(read: Read, cx: LookContext, view: SessionView): void {
    // Rows that arrived out of sight are new, but open no other tab.
    if (!this.isOpened) this.ui = recordTabs(this.ui, view, hostFactsOf(read), Date.now()).ui
    this.isOpened = true
    this.read = read
    this.viewed = { read, view }
    this.pane.tookRead(this, Date.now())
    this.advance([{ type: 'read', host: hostFactsOf(read) }], cx)
  }

  /** Gives the controller how its presses went, once a read checked them, and draws. */
  settled(cx: LookContext): void {
    if (this.comingRead === null) this.takeNext(null)
    this.hearPresses(cx)
    checkOuts(this, this.queue, cx)
  }

  /**
   * Gives the controller how the presses that ended since the last call went, and draws. While a read waits it hears of
   * them with that read, whose view shows what they did.
   */
  hearPresses(cx: LookContext): void {
    if (this.comingRead === null && this.hearEnds(cx)) this.viewCache.prepare(cx)
    cx.notify()
  }

  load(cx: LookContext, isCheck = false): void {
    if (this.key !== null) this.pane.read(this.key, cx, isCheck)
  }

  /**
   * Runs `events` through the shared controller, as `advance` does, and draws when they changed what is drawn. It
   * hears of the presses that ended first, since the controller drops a press it takes for a repeat of one still out.
   * A move of the selection waits for the step that tells the controller of the last press, which can move it too, and
   * goes when the person picks a row or a tab before that step.
   */
  apply(events: UiEvent[], cx: LookContext, from: PressedButton | null = null): void {
    const isWaiting = this.isShownNew || this.waitingSteps.length > 0
    if (isWaiting && events.every(e => e.type === 'step')) {
      this.waitingSteps.push(...events)
      this.pane.applied(this, false, Date.now())
      return cx.notify()
    }
    if (events.some(isPick)) this.waitingSteps = []
    const isEndHeard = this.hearEnds(cx)
    const isDrawn = this.advance(events, cx, from) || isEndHeard
    if (this.isCurrent()) this.viewCache.prepare(cx)
    if (isDrawn) cx.notify()
  }

  /**
   * Runs `events` through the shared controller, then its commands, then the answers of presses that ended. Gives
   * whether that changed what is drawn: list use and typing do so only when their commands do. An event from a button
   * drawn before the pane left the page runs here too, so its press goes to this page's session.
   */
  private advance(events: UiEvent[], cx: LookContext, from: PressedButton | null = null): boolean {
    const now = Date.now()
    const { view } = this
    if (view === null) return false
    const isMove = events.some(isLookMove)
    if (events.some(e => e.type === 'read')) this.shownRead = this.queue.shown
    if (isMove) this.pane.moving(this, now)
    const applied = applyEvents(this.ui, view, events, now)
    // A press Herdr stops here keeps its id, so the next one gets another.
    this.ui = { ...this.ui, nextPressId: applied.ui.nextPressId }
    const sends = applied.commands.map(c => {
      const timed = c.kind === 'press' ? timePress(this, this.pane, c, cx) : null
      return () => (c.kind === 'press' ? sendPress(this, this.pane, c, timed, from, cx) : this.run(c, cx))
    })
    this.ui = applied.ui
    if (isMove) this.pane.applied(this, events.every(isPressOnly), now)
    for (const send of sends) send()
    if (this.isCurrent()) scheduleWake(this, applied.nextWakeAt, view, cx)
    else this.ui = closed(this.ui)
    const isDrawn = !events.every(e => e.type === 'list-input' || e.type === 'edit-draft')

    return this.hearEnds(cx) || this.isShownNew || isDrawn
  }

  /** Whether the presses the look draws applied changed since the controller last heard a read. */
  private get isShownNew(): boolean {
    return this.readSession !== null && this.shownRead !== this.queue.shown
  }

  /** Whether the look draws a press applied that the controller has not heard of. */
  get hasNewPress(): boolean {
    return this.readSession !== null && this.queue.shown.some(s => !this.shownRead.includes(s))
  }

  /** Gives the controller a read when the presses the look draws applied changed, as their host's publish would. */
  private hearShown(cx: LookContext): boolean {
    const read = this.readSession
    if (read === null || !this.isShownNew) return false
    this.advance([{ type: 'read', host: hostFactsOf(read) }], cx)
    return true
  }

  private hearEnds(cx: LookContext): boolean {
    if (this.view === null || !this.queue.holdsEnded('session')) return false
    this.advance(
      this.queue.takeEnded('session').map(e => ({ type: 'press-settled', pressId: e.uiPressId, outcome: e.outcome })),
      cx,
    )
    return true
  }

  run(c: Exclude<UiCommand, { kind: 'press' }>, cx: LookContext): void {
    if (c.kind === 'save-collapse') this.saveCollapse(c.id, c.isCollapsed, cx)
    else if (c.kind === 'read') this.load(cx)
    else if (c.kind === 'reveal') this.revealed = { tab: c.tab, id: c.id }
    else if (c.kind === 'tab-shown' && c.startsOver && this.isCurrent()) this.pane.startOver(this, c.tab)
  }

  /**
   * Runs once a finished draw showed the page, and `revealed` on it. A move since that draw was worked out waits for the
   * next, and so does a read.
   */
  drew(revealed: SessionPage['revealed'], cx: LookContext): void {
    if (this.revealed === revealed) this.revealed = null
    const isReadDue = this.comingRead !== null && this.viewCache.isDue(this.comingRead)
    if (isReadDue) cx.timer.after(0, cx => cx.notify())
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
