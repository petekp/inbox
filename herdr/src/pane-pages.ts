import { hasCoordinatorPage } from '../../core/view/coordinator-page'
import { liveAncestorsOf, sessionDisplayName, type Scope, type SessionKey } from '../../core/domain/session-tree'
import { HELP_COPY } from '../../core/view/help'
import { freshUi, type UiEvent } from '../../core/view/ui-controller-types'
import { namedIn } from '../../core/view/go-there'
import type { ShownTab } from '../../core/view/tabs'
import { helpShown, shownTab } from '../../core/view/ui-controller-tabs'
import { LEVEL_ALL } from './blocks'
import type { Block } from './blocks'
import type { NamedElsewhere } from './draw'
import { HERDR_LOOK } from './controller'
import type { Followed, PageFollowed } from './follow'
import type { LookContext } from './look-presses'
import type { ListScroll } from './paint-list'
import { keptPages } from './kept-pages'
import { isTabEmpty } from './page-rows'
import { appHomeOf } from './machine'
import { HOME, followTerminal, goBack, goUpTo, isShowable, moved, openSession, pathOf, toggleHelp } from './nav-stack'
import type { Page, Stack } from './nav-stack'
import { sessionNameOf, sessionsAt, type Sessions } from './scope'
import type { ScopeController } from './scope-controller'
import type { ScopedList } from './scoped-list'
import type { HomeKey } from './session-homes'
import { SessionPage, type PagePane } from './session-page'
import { isLeaving, type Slide, type Turn } from './slide'

/** What the pages use of the pane. */
type PagesPane = PagePane & {
  /** What runs on the terminal the look follows. */
  readonly atTerminal: Followed
  scopes: ScopeController
  /** The session page of the last finished draw. */
  readonly page: SessionPage
  /** What the last finished draw showed. */
  readonly drawn: { slide: Slide<unknown> }
  /** Scrolls every tab of a session's page to its top. */
  startSessionOver(homeKey: HomeKey): void
  readonly scroll: Pick<ListScroll, 'startOver'> | null
  /** Whether anyone can see the pane. */
  isOnScreen(): boolean
}

/** How a page came into view, which says where it is scrolled and whether it may open on Asks. */
type Move = 'open' | 'back' | 'follow'

/** A page above the one that shows, as the bar names it. */
export type Level = { page: Page; label: string }

/** The bar at the top of every page. */
export type Bar = {
  title: string
  /** The pages above it, All first. */
  above: Level[]
  /** On All, the session on the terminal the look follows, or null when it has none with an inbox. */
  here: { key: SessionKey; label: string } | null
}

/** Stands for the bar's button on All where a block's id says which line's press left All. */
const HERE_BUTTON = 'page-here'

/** A list of sessions' rows, with the sessions it lists. */
type ShownRows = { list: ScopedList; scope: Scope }

/** The rows of other sessions on a session's page. `hasRuns` says whether the session runs others, whose rows it lists. */
type PageRows = ShownRows & { hasRuns: boolean }

const EVERY_SESSION: Scope = { kind: 'all' }

/**
 * The pages of the pane: All, then the sessions that run the one on top, then that one, which is the followed terminal's or
 * one the person opened. One shows at a time, and each session keeps its own `SessionPage`, so a press goes to the session
 * it was made on.
 *
 * Herdr can stop a draw and keep the tree before it on screen. So a move or a draw changes a copy, and the pane takes that
 * copy, and leaves the page it turned from, as a draw of it finishes.
 */
export class PanePages {
  stack: Stack = HOME
  /** The page of the session on top, or one with no session, as on All. */
  page: SessionPage
  kept: ReadonlyMap<HomeKey, SessionPage> = new Map()
  /** The sessions and the pages, bottom to top. */
  sessions: Sessions
  private path: Page[] = [{ is: 'none' }]
  private leftPage: SessionPage
  /** How the page on top came into view, until the look has brought it there. */
  private entering: Move | null = null
  /** The way the last move brings its page in, or null for one that shows its page at once, as another terminal's does. */
  turn: Turn | null = null
  /** The block on All whose press opened the page on top, until a finished draw shows that page. */
  private pressedLine: string | null = null
  /** The block on All whose press last left it, `HERE_BUTTON` for the bar's button, or null when something else did. */
  private leftLine: string | null = null
  /** All's list while All shows, or null on a session's page. */
  shown: ShownRows | null = null
  /**
   * The rows of other sessions that the page on top draws, or null when no session has the page. Those of the sessions
   * it runs stay while a reply is open on one, though the last of those sessions ended.
   */
  under: PageRows | null = null

  constructor(private readonly pane: PagesPane) {
    this.page = new SessionPage(null, pane)
    this.leftPage = this.page
    this.sessions = sessionsAt(pane.scopes.provider, null, Date.now())
  }

  /** Finds the session an item on the page on top sends the person to. */
  get named(): NamedElsewhere {
    const { key } = this.page
    const namedBy = namedIn(this.sessions.tree)
    return item => (key === null ? null : namedBy(key, item))
  }

  get top(): Page {
    return this.path.at(-1) ?? { is: 'none' }
  }

  get isHelpShown(): boolean {
    return this.stack.isHelpShown
  }

  /** Whether a session's page shows, and not All or Help. */
  get isInboxShown(): boolean {
    return !this.isHelpShown && this.shown === null
  }

  /** All's list while All shows, or null. */
  get list(): ScopedList | null {
    return this.shown?.list ?? null
  }

  /**
   * Takes what Herdr lists now. `followedKey` is the session on the terminal the look follows, and `isMoved` says the
   * person went to another terminal, rather than closed the one they were on. A session that starts in the followed
   * terminal while a reply is open on All leaves the person on All, also once the reply closes.
   */
  sync(followedKey: SessionKey | null, isMoved: boolean, now: number, cx: LookContext): void {
    const { place } = this
    this.sessions = sessionsAt(this.pane.scopes.provider, followedKey, now)
    if (isMoved) this.stack = followTerminal(this.stack)
    if (isMoved && this.leftLine === HERE_BUTTON) this.leftLine = null
    const isLeavingAll = this.top.is === 'all' && pathOf(this.stack, this.sessions).at(-1)?.is !== 'all'
    if (!isMoved && isLeavingAll && this.isReplyOpen) this.stack = { ...this.stack, at: 'all' }
    const arrival = this.pane.scopes.goToAsk.arrival(followedKey, now)
    if (arrival) this.stack = HOME
    this.settle('follow', cx)
    if (arrival && this.page.key === followedKey) {
      this.page.startWith(arrival)
      this.pane.scopes.goToAsk.arrived()
    }
    if (this.place !== place) this.turn = null
    this.kept = keptPages(
      this.kept,
      [this.page, this.pane.page, this.leftPage],
      page => this.listedOf(page) !== undefined,
    )
    this.pane.scopes.dropClosed(new Set([...this.kept.values()].map(page => page.key)))
  }

  /** The row whose text field is open on the page, for a session that can still take it, or null. */
  get typing(): string | null {
    return this.fieldList ? this.fieldList.typing : this.typingOn(this.page)
  }

  /** The list whose text field is open, or whose page has no other: All's, or that of the other sessions' rows here. */
  get fieldList(): ScopedList | null {
    const { list, under } = this
    return list ?? (under !== null && under.list.typing !== null ? under.list : null)
  }

  /** The page or list on screen, which owns its field. */
  get fieldOwner(): SessionPage | ScopedList {
    return this.fieldList ?? this.page
  }

  /** Whether the person has a reply open on the page, or the window of a question's points. */
  private get isReplyOpen(): boolean {
    return this.typing !== null || Boolean(this.page.ui.pointsPage)
  }

  /** The row of `page` whose text field shows, or null, as while the page says its session ended or can't be read. */
  typingOn(page: SessionPage): string | null {
    const isMessage = page === this.page && (this.followed.is !== 'session' || page.readSession === null)
    return isMessage ? null : page.ui.typing
  }

  /** Closes a text field that `page` has open and does not show. Its draft stays. */
  dropField(page: SessionPage): void {
    if (this.typingOn(page) === null) page.ui = { ...page.ui, typing: null }
  }

  /** Closes the page's own field once the cursor is on another session's row. Gives whether one was open. Its draft stays. */
  dropOwnField(): boolean {
    const { page, under } = this
    if (page.ui.typing === null || under === null || under.list.selectedKey === null) return false
    page.ui = { ...page.ui, typing: null }
    return true
  }

  /** Closes the text field of the page or list on screen. Its draft stays. */
  closeField(): void {
    if (this.fieldList) this.fieldList.leave()
    else this.page.ui = { ...this.page.ui, typing: null }
  }

  /** Names the page on top, so a press can tell whether the page it was drawn on still is. */
  get place(): string {
    return JSON.stringify([this.top, this.isHelpShown])
  }

  /** Whether the page on top is still sliding out, so it comes back as it was rather than from its top. */
  private get isTurnedBack(): boolean {
    return isLeaving(this.pane.drawn.slide, this.place, Date.now())
  }

  /** The person went to another tab, so the pane shows its own terminal's session when they return, unless a reply is open. */
  leaveTab(cx: LookContext): void {
    if (this.isReplyOpen) return
    if (JSON.stringify(this.stack) === JSON.stringify(HOME)) return
    this.stack = HOME
    this.settle('follow', cx)
    this.turn = null
  }

  /**
   * Opens the page of session `key`. `line` is the block on All that was pressed, which the way back brings into view,
   * with the cursor when `j` and `k` stop on it.
   */
  open(key: SessionKey, cx: LookContext, line?: string): void {
    if (this.pane.scopes.provider.entryOf(key) === undefined) return
    const depth = this.path.length
    this.pressedLine = line ?? null
    this.stack = openSession(this.stack, key, this.sessions)
    this.settle('open', cx)
    this.turn = this.path.length < depth ? 'back' : 'in'
  }

  /** Opens the page of session `key` from `line`, then runs `steps` there. */
  openAt(key: SessionKey, steps: UiEvent[], cx: LookContext, line: string): void {
    this.open(key, cx, line)
    if (this.page.key === key) this.page.startWith(steps)
  }

  /** Opens the followed terminal's session `key` from the bar's button on All, which All comes back from where it was. */
  openHere(key: SessionKey, cx: LookContext): void {
    this.open(key, cx, HERE_BUTTON)
  }

  /** Goes up to `page`, one of the pages above the top one, or up one page without it. Under Help, the top page is above. */
  back(cx: LookContext, page?: Page): void {
    this.pressedLine = null
    this.stack = page ? goUpTo(this.stack, page, this.sessions) : goBack(this.stack, this.sessions)
    this.settle('back', cx)
    this.turn = 'back'
  }

  toggleHelp(cx: LookContext): void {
    this.stack = toggleHelp(this.stack)
    if (this.isHelpShown && !this.isTurnedBack) this.pane.scroll?.startOver('help')
    this.settle('back', cx)
    this.turn = this.isHelpShown ? 'in' : 'back'
  }

  /** The person moved on the page, so the session they came back from is no longer highlighted. */
  moved(): void {
    this.stack = moved(this.stack)
  }

  /**
   * The block of `blocks` for the session the person came back from to All, or for the nearest session above it, or null
   * once a draw showed All or the bar's button left it. A session has several on a list, and the one the person pressed
   * comes first, also when they came up through the sessions that run the one it opened.
   */
  cameFrom(blocks: readonly Block[]): string | null {
    const { leftKey } = this.stack
    const isLeftInPlace = this.leftLine === HERE_BUTTON
    if (leftKey === null || isLeftInPlace || this.top.is !== 'all' || !this.list?.isOpening) return null
    const keys = [...this.aboveIn(leftKey), leftKey]
    const isInLine = (key: SessionKey) => keys.includes(key) || this.aboveIn(key).includes(leftKey)
    const pressed = blocks.find(b => b.id === this.leftLine && 'opens' in b && b.opens && isInLine(b.opens))
    if (pressed) return pressed.id
    const shown = keys.map(key => blocks.find(b => 'opens' in b && b.opens === key))
    return shown.findLast(b => b !== undefined)?.id ?? null
  }

  /** The live sessions that run session `key`, root first. */
  private aboveIn(key: SessionKey): SessionKey[] {
    return liveAncestorsOf(this.sessions.tree, key).map(node => node.summary.sessionKey)
  }

  /** Shows `tab` of the session on top. */
  pick(tab: ShownTab, cx: LookContext): void {
    const { page } = this
    this.moved()
    page.isTabSettled = true
    const now = Date.now()
    const isListKept = [page.ui.tab, tab].every(t => isTabEmpty(page, page.view, t, now))
    this.under?.list.changeTab(isListKept)
    this.settle('back', cx)
    if (page.view === null) page.ui = { ...page.ui, tab }
    else page.apply([{ type: 'show-tab', tab }], cx)
  }

  /** Shows row `id` of a session the page's session runs, on `tab`, with the cursor on it. */
  showRunRow(tab: ShownTab, id: string, cx: LookContext): void {
    this.pick(tab, cx)
    this.under?.list.selectRow(id, cx)
    this.page.revealed = { tab, id }
  }

  /** The entry of the page's session while Herdr lists it under the app home the page was opened for. */
  private listedOf(page: SessionPage) {
    const listed = page.key === null ? undefined : this.pane.scopes.provider.entryOf(page.key)
    return listed?.homeKey === page.homeKey ? listed : undefined
  }

  /** Works out the page to show and brings it into view. */
  private settle(move: Move, cx: LookContext): void {
    const { stack, sessions, pane } = this
    const now = Date.now()
    this.path = pathOf(stack, sessions)
    for (const page of this.kept.values()) page.entry = this.listedOf(page) ?? page.entry
    const comesAs = move === 'open' && this.isTurnedBack ? 'back' : move
    this.show(this.top.is === 'session' ? this.top.key : null, comesAs, now)

    const { page, top } = this
    const { key } = page
    const runsOthers = key !== null && hasCoordinatorPage(sessions.tree, key)
    const runs = key === null ? null : pane.scopes.runBy(key)
    const isReplying = runs !== null && runs.typing !== null
    const hadRuns = this.under !== null && this.under.list === runs && this.under.hasRuns
    this.under =
      key !== null && runs !== null
        ? { list: runs, scope: { kind: 'fleet', rootKey: key }, hasRuns: runsOthers || (isReplying && hadRuns) }
        : null
    page.settleTab(runsOthers, sessions.unread.length === 0)

    this.shown = top.is === 'all' ? { list: pane.scopes.all, scope: EVERY_SESSION } : null
    const isCovered = stack.isHelpShown || this.shown !== null
    if (page.ui.isHelpShown !== isCovered) page.ui = helpShown(page.ui, isCovered, now)
    if (this.entering === null) return
    page.enter(cx, this.entering === 'back')
    this.entering = null
  }

  /** Leaves the page and the list `from` showed, once a finished draw shows these pages. */
  turned(from: PanePages): void {
    // The person can already have turned back while this intermediate page waited to be drawn.
    if (from.page !== this.page && from.page.isCurrent()) return
    const isListLeft = from.list !== this.list
    if (isListLeft && from.list !== null) {
      from.list.leave()
      from.list.isOpening = true
      const { pressedLine } = this
      const isKeyStop = pressedLine !== null && from.list.drawn.rowIds.includes(pressedLine)
      if (isKeyStop) from.list.selectedKey = pressedLine
      this.leftLine = pressedLine
    }
    this.pressedLine = null
    if (isListLeft && this.list !== null) this.page.ui = { ...this.page.ui, typing: null }
    if (from.under !== null && from.under.list !== this.under?.list) {
      from.under.list.leave()
      from.under.list.isOpening = true
    }
    if (from.page === this.page) return
    from.page.leave(Date.now())
    this.leftPage = from.page
  }

  /** Leaves `list` unless these pages show it, as after a press on a page that has gone. */
  leaveUnshown(list: ScopedList): void {
    if (list !== this.list && list !== this.under?.list) list.leave()
  }

  /** Stays on these pages, though `coming` was to show next. `tab` is the session's tab on screen, if one is. */
  stay(coming: PanePages, tab: ShownTab): void {
    const { page } = this
    const now = Date.now()
    if (coming.page !== page) coming.page.leave(now)
    if (this.isInboxShown && page.ui.tab !== tab) page.ui = shownTab(page.ui, tab, now)
  }

  /** Puts the page of session `key` on top, or one with no session. */
  private show(key: SessionKey | null, move: Move, now: number): void {
    const { pane, page: last } = this
    const entry = key === null ? undefined : pane.scopes.provider.entryOf(key)
    const known = entry
      ? this.kept.get(entry.homeKey)
      : [...this.kept.values()].find(p => key !== null && p.key === key)
    if (known === last || (known === undefined && entry === undefined && last.key === null)) return
    if (last !== pane.page) last.leave(now)
    if (known !== undefined && known === pane.page) {
      this.page = known
      this.entering = null
      return
    }
    const ui = move === 'open' ? freshUi(HERDR_LOOK) : freshUi(HERDR_LOOK, last.ui.tab)
    const page = known ?? new SessionPage(entry ?? null, pane, ui)
    page.shownAt = now
    if (move === 'open') page.isTabSettled = false
    const { homeKey } = page
    if (homeKey !== null) {
      this.kept = new Map(this.kept).set(homeKey, page)
      if (move !== 'back') pane.startSessionOver(homeKey)
    }
    this.entering = move
    this.page = page
  }

  /** What runs on the terminal of the page's session, or on the terminal the look follows for a page with none. */
  get followed(): PageFollowed {
    const { entry } = this.page
    const { atTerminal } = this.pane
    const isAtTerminal = entry?.sessionKey === this.sessions.followedKey && atTerminal.is !== 'no-inbox'
    if (entry === null || isAtTerminal) return atTerminal
    if (this.listedOf(this.page) === undefined) return { is: 'gone' }
    const { terminal, sessionId, machine, agent, place } = entry
    if (entry.ended) return { is: 'ended', terminal }
    return { is: 'session', terminal, sessionId, machine, appHome: appHomeOf(place.appHome()), agent }
  }

  /** The terminal of the page's session when it is a live one the look does not follow, or null. */
  get otherTerminal(): string | null {
    const { followed, page } = this
    const isOther = page.key !== null && page.key !== this.sessions.followedKey
    return isOther && followed.is === 'session' ? followed.terminal : null
  }

  private nameOf(page: Page): string {
    if (page.is === 'all') return 'All sessions'
    const ownName = this.page.entry === null ? 'Inbox' : sessionDisplayName(this.page.entry.name)
    return page.is === 'session' ? (sessionNameOf(this.sessions.tree, page.key) ?? ownName) : ownName
  }

  get bar(): Bar {
    const { top, isHelpShown, sessions } = this
    const { followedKey } = sessions
    const above = isHelpShown ? this.path : this.path.slice(0, -1)
    const isAtTerminal =
      this.pane.atTerminal.is === 'session' && followedKey !== null && isShowable(followedKey, sessions)
    const isHereShown = top.is === 'all' && !isHelpShown && isAtTerminal

    return {
      title: isHelpShown ? HELP_COPY.name : this.nameOf(top),
      above: above.map(page => ({ page, label: page.is === 'all' ? LEVEL_ALL : this.nameOf(page) })),
      here: isHereShown ? { key: followedKey, label: this.nameOf({ is: 'session', key: followedKey }) } : null,
    }
  }
}
