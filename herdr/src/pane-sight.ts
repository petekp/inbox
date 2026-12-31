import type { SessionKey } from '../../core/domain/session-tree'
import type { UiState } from '../../core/view/ui-controller-types'
import { visible } from '../../core/view/ui-controller-tabs'
import type { CachedSession } from './cached-session'
import type { ReadHooks } from './entry-reads'
import type { LookContext } from './look-presses'
import { choosesAnew } from './opening-tab'
import type { PaneContext } from './paint-context'
import type { PanePages } from './pane-pages'
import type { HomeKey } from './session-homes'
import type { SessionPage } from './session-page'

/**
 * How many looks in a row find a draw asked for and not made before the pane counts as hidden. One can fall in a stall.
 * One is enough once Herdr names another tab or a zoomed pane as the one in front.
 */
const HIDDEN_LOOKS = 2

/** How late a draw is before it can say that the pane was hidden. In a stall, a pane in view can wait longer for one. */
const LATE_DRAW_MS = 250

/** How often one hidden pane works out a page, and how often any of them in the app does, since the app waits for each. */
const HIDDEN_PAGE_MS = 5_000
const APP_HIDDEN_PAGE_MS = 2_000
/** How long after a hidden page the next turn is any pane's. */
const UNUSED_TURN_MS = 4_000

/** How long the pages stay at rest for the reads that start as the pane comes back into sight or comes to a page. */
export const LONGEST_READ_MS = 3_000

/** How long after the pane comes back into sight All can still take its order anew, for the reads that begin then. */
const RETURN_ARRANGE_MS = 1_000

/** What a page shows: one session, rows of many, as All and a coordinator's page do, or neither, as Help. */
type Shows = SessionKey | 'list' | null

/** Whether `ms` have passed since `at`. A clock that was set back counts as past. */
export const isPast = (at: number, ms: number, now: number): boolean => Math.abs(now - at) >= ms

/**
 * Whether the person can see the pane. Herdr draws no hidden pane and does not say when it hides one, and as the pane
 * comes back Herdr shows the page last worked out. So a hidden pane still works out a page now and then, and every page
 * is at rest from when the pane was hidden until one worked out after it came back.
 */
export class PaneSight {
  private static hiddenPageAt = -Infinity
  /** When the pane that waits longest for its turn last worked out a page while hidden. */
  private static longestWaitFrom = Infinity
  private state: 'in' | 'out' | 'back' = 'in'
  /** Since when a draw the pane asked for has not come, or null. */
  private drawDueSince: number | null = null
  private isPageDue = false
  private missedLooks = 0
  private wasInFront = true
  /** Whether a look since the last draw found another tab or a zoomed pane in front of the pane. */
  private isBehind = false
  private pageAt = -Infinity
  /** The sessions whose reads the pages wait for, and since when. A list waits for each, and a session's page for its own. */
  private awaited: ReadonlyMap<SessionKey, number> = new Map()
  private shows: Shows = null
  /**
   * Counts the times the pane came back into sight or came to a page, and the awaited reads that found something. Names
   * the last one a page at rest showed.
   */
  private returns = { made: 0, shown: 0 }
  private cameAt = 0
  private drawnAt = 0
  /** When a look last found the pane in the window in use, showing all that it asked Herdr to draw. */
  private seenAt = 0
  /** Whether the page now opens on another tab than the one of the picture Herdr shows first. */
  private isPictureOld = false
  private isAway = false
  /** Whether the person pressed, moved or scrolled in the pane since it was last hidden, and so knows its rows' order. */
  private isInUse = false
  /** Whether the window of a question's points covers the pane. Its pages are at rest, so none moves as the window goes. */
  isCovered = false

  get isOut(): boolean {
    return this.state === 'out'
  }

  /** The pane asked Herdr to draw it, with a page worked out anew. */
  drawAsked(now: number): void {
    this.drawDueSince ??= now
    this.isPageDue = true
  }

  /** A read found something that a draw still to be asked for shows, so the page before it is not the last at rest. */
  changeWaits(): void {
    this.isPageDue = true
  }

  /**
   * The person acted on the rows as they are, so they keep their order until the pane was hidden again. Gives whether
   * a page begun before could still change it.
   */
  acted(): boolean {
    const wasSortedAfresh = this.isSortedAfresh
    this.isInUse = true
    return wasSortedAfresh
  }

  private get isSortedAfresh(): boolean {
    return this.state !== 'in' && !this.isInUse
  }

  /** `isSortedAfresh` for a page that holds still once the person looks at it: not after its first moments back. */
  isArrangedAgain(now: number): boolean {
    return this.isSortedAfresh && (this.isOut || !isPast(this.cameAt, RETURN_ARRANGE_MS, now))
  }

  /** The person used the pane, so they see it, however late its draws are. */
  used(now: number): void {
    this.acted()
    this.missedLooks = 0
    if (!this.isOut) this.drawnAt = now
  }

  /**
   * Takes a look at whether Herdr shows the pane. `isInFront` is whether Herdr has its tab in front and no other pane
   * zoomed over it. Only a draw that does not come says that the pane is hidden: the app can be hidden with the pane in
   * front. Gives whether to ask for one.
   */
  looked(isInFront: boolean): boolean {
    const isLeft = this.wasInFront && !isInFront
    this.wasInFront = isInFront
    this.isBehind ||= !isInFront
    const isDrawDue = this.drawDueSince !== null
    this.missedLooks = isDrawDue ? this.missedLooks + 1 : 0
    if (this.missedLooks >= (isInFront ? HIDDEN_LOOKS : 1) && !this.isOut) {
      this.state = 'out'
      this.wasHidden()
    }

    return !isDrawDue && (isLeft || (this.isOut && isInFront))
  }

  /** The pane is in front in the window the person uses. They can read a page that nothing draws anew for minutes. */
  inUse(now: number): void {
    if (!this.isOut && this.drawDueSince === null) this.seenAt = now
  }

  /** The hidden pane's page moved to another tab, so its next picture waits for no turn. */
  tabMoved(): void {
    this.isPictureOld = true
  }

  private wasHidden(): void {
    this.isInUse = false
  }

  /** Whether the person went to another tab than the pane's since the last call. */
  wentAway(tab: string, focusedTab: string): boolean {
    const wasAway = this.isAway
    this.isAway = focusedTab !== tab
    return this.isAway && !wasAway
  }

  /** Runs as Herdr draws the pane. Gives whether it comes back into sight. */
  drew(now: number): boolean {
    const isLate = this.drawDueSince !== null && isPast(this.drawDueSince, LATE_DRAW_MS, now)
    const isBack = this.isOut || (isLate && this.isBehind)
    this.isBehind = false
    this.drawDueSince = null
    this.missedLooks = 0
    if (isBack) {
      if (!this.isOut) this.wasHidden()
      this.isPageDue = true
      this.came(now)
    } else this.drawnAt = now
    return isBack
  }

  /**
   * Whether the hidden pane may work out a page now. The pane that waits longest goes first, or any pane once that one
   * let its turn pass, as when it was closed. A page from a time still to come was before the clock was set back.
   * `isPlaced` asks Herdr for its list of panes, so it runs only for a pane whose turn has come. One that is not placed
   * leaves the turn to another, and waits as after a page. A page that moved to another tab comes at once.
   */
  takesHiddenPage(now: number, isPlaced: () => boolean): boolean {
    if (this.pageAt > now) this.pageAt = -Infinity
    if (!this.isOut || !(this.isPictureOld || this.isTurn(now))) return false
    this.isPictureOld = false
    this.pageAt = now
    PaneSight.longestWaitFrom = Infinity
    if (!isPlaced()) return false
    PaneSight.hiddenPageAt = now
    return true
  }

  private isTurn(now: number): boolean {
    if (!isPast(this.pageAt, HIDDEN_PAGE_MS, now)) return false
    PaneSight.longestWaitFrom = Math.min(PaneSight.longestWaitFrom, this.pageAt)
    const isFirst = this.pageAt === PaneSight.longestWaitFrom || isPast(PaneSight.hiddenPageAt, UNUSED_TURN_MS, now)
    return isFirst && isPast(PaneSight.hiddenPageAt, APP_HIDDEN_PAGE_MS, now)
  }

  /** Has the pages that show one of `keys` stay at rest until its read, just started, ends, for `LONGEST_READ_MS` at most. */
  readsStarted(keys: SessionKey[], now: number): void {
    this.awaited = new Map([...this.awaited, ...keys.map(key => [key, now] as const)])
    if (!this.isOut) this.came(now)
  }

  private came(now: number): void {
    this.state = 'back'
    this.cameAt = now
    this.returns.made += 1
  }

  /** Ends the wait for the read of `key`. A read that began before the wait says nothing of what the person came to. */
  readEnded(key: SessionKey, begunAt: number): void {
    const from = this.awaited.get(key)
    if (from === undefined || begunAt < from) return
    if (this.isPageDue) this.returns.made += 1
    this.stopWaiting(other => other === key)
  }

  private stopWaiting(isOver: (key: SessionKey, from: number) => boolean): void {
    this.awaited = new Map([...this.awaited].filter(([key, from]) => !isOver(key, from)))
    this.settle()
  }

  private get isWaiting(): boolean {
    const { shows } = this
    return shows === 'list' ? this.awaited.size > 0 : shows !== null && this.awaited.has(shows)
  }

  /** Lets pages move again once one at rest showed all that the reads found. */
  private settle(): void {
    const isShown = this.returns.shown === this.returns.made
    if (this.state === 'back' && isShown && !this.isPageDue && !this.isWaiting) this.state = 'in'
  }

  /**
   * For a page whose work begins: whether it is drawn at rest, whether it sorts its rows afresh, and what to run once it
   * is on screen. `isBehind` is whether it leaves out what the last reads found. The page after it shows that, still at
   * rest when it `isNextAtRest`.
   */
  pageBegins(
    now: number,
    shows: Shows,
    isBehind = false,
  ): {
    isAtRest: boolean
    isSortedAfresh: boolean
    isArrangedAgain: boolean
    isNextAtRest: boolean
    shown: () => void
  } {
    const { made } = this.returns
    this.isPageDue = false
    this.shows = shows
    this.stopWaiting((_, from) => isPast(from, LONGEST_READ_MS, now))
    if (this.state === 'in' && this.isWaiting) this.state = 'back'
    const isNextAtRest = isBehind && this.state === 'back' && !isPast(this.cameAt, LONGEST_READ_MS, now)
    if (isNextAtRest) this.returns.made += 1
    return {
      isAtRest: this.state !== 'in' || this.isCovered,
      isSortedAfresh: this.isSortedAfresh,
      isArrangedAgain: this.isArrangedAgain(now),
      isNextAtRest,
      shown: () => {
        this.returns.shown = Math.max(this.returns.shown, made)
        this.settle()
      },
    }
  }

  /** `ui` while nobody sees its page. A new row the person has not seen keeps its title tint until they do. */
  hiddenUi(ui: UiState): UiState {
    const newRows = Object.fromEntries(
      Object.entries(ui.newRows).map(([id, row]) => {
        const isUnseen = ui.isVisible && row.shownAt !== null && row.shownAt > this.drawnAt
        return [id, isUnseen ? { ...row, shownAt: null } : row]
      }),
    )
    return visible({ ...ui, newRows }, false, Math.max(this.drawnAt, this.seenAt))
  }
}

type Look = {
  sight: PaneSight
  steps: { heardOfPress(): void; withNobodyWaiting(change: () => void): void }
  tab: string | null
  /** The page on screen. */
  readonly page: SessionPage
  /** The pages the next draw shows. */
  readonly shownNext: PanePages
  nextPages(): PanePages
  isOnScreen(): boolean
  /** Takes what Herdr lists now, and turns to the page for it. */
  track(cx: PaneContext): void
  scopes: {
    refresh(cx: LookContext): void
    provider: { live: { sessionKey: SessionKey }[]; entryOf(key: SessionKey): CachedSession | undefined }
  }
}

/** What on `pages` keeps rows in place while the person can see them: the page's session, and its lists. */
const holdersOn = ({ page, shown, under }: Pick<PanePages, 'page' | 'shown' | 'under'>): { ui: UiState }[] => [
  page,
  ...[shown, under].flatMap(rows => rows?.list.settled ?? []),
]

/** Has the hidden pane's page and lists hold nothing for the person to see. */
export function hide({ sight, shownNext }: Pick<Look, 'sight' | 'shownNext'>): void {
  for (const shown of holdersOn(shownNext)) shown.ui = sight.hiddenUi(shown.ui)
}

/** Takes a look at whether the person sees the pane, whose tab shows its own terminal's session again once they go to another. */
export function lookAtPane(
  look: Look,
  { focusedTab, isWindowInUse }: { focusedTab: string | null; isWindowInUse: boolean },
  cx: LookContext,
): void {
  const { sight, tab } = look
  const now = Date.now()
  const isInFront = look.isOnScreen()
  if (sight.looked(isInFront)) cx.notify()
  if (isInFront && isWindowInUse) sight.inUse(now)
  if (sight.isOut && look.shownNext.page.ui.isVisible) hide(look)
  if (sight.isOut && choosesAnew(look, now)) {
    sight.tabMoved()
    cx.notify()
  }
  if (focusedTab === null || tab === null || !sight.wentAway(tab, focusedTab)) return
  look.nextPages().leaveTab(cx)
  cx.notify()
}

/** Tells the controller that the rows of `page` are back in sight, since the read of an unchanged file tells it nothing. */
export function hearInSight({ steps }: Pick<Look, 'steps'>, page: SessionPage, cx: LookContext): void {
  cx.timer.after(0, own => steps.withNobodyWaiting(() => page.isCurrent() && page.apply([{ type: 'tick' }], own)))
}

/**
 * Reads the session of `page`, and has it draw at rest what the read finds, since that changed before the person came.
 * The sessions it runs were read while the pane was in view, or are being read since it came back.
 */
export function readAtRest({ sight, steps }: Pick<Look, 'sight' | 'steps'>, page: SessionPage, cx: LookContext): void {
  if (page.key !== null && page.read !== null) sight.readsStarted([page.key], Date.now())
  page.load(cx, true)
  hearInSight({ steps }, page, cx)
}

/** Reads every session Herdr lists by now, since any can have changed or started while the pane was out of sight. */
function readAllAtRest(look: Look, cx: PaneContext): void {
  const { sight, scopes } = look
  const from = Date.now()
  look.track(cx)
  sight.readsStarted(
    scopes.provider.live.map(session => session.sessionKey),
    from,
  )
  if (look.shownNext.list === null) readAtRest(look, look.shownNext.page, cx)
  scopes.refresh(cx)
}

/** Runs as the pane comes back into sight, before its next page is worked out. */
export function cameBack(look: Look, cx: PaneContext): void {
  const { shownNext } = look
  const now = Date.now()
  hide(look)
  choosesAnew(look, now)
  for (const shown of holdersOn(shownNext)) shown.ui = visible(shown.ui, true, now)
  cx.timer.after(0, own => readAllAtRest(look, own))
}

/** Tells the session pages of the pane, and its sight, of each read of their sessions. */
export function readHooksOf(look: Pick<Look, 'sight' | 'page' | 'shownNext' | 'steps'>, cx: LookContext): ReadHooks {
  const shownOf = (key: SessionKey, home: HomeKey) =>
    [look.page, look.shownNext.page].find(page => page.key === key && page.homeKey === home)

  return {
    held: (key, home) => shownOf(key, home)?.took(cx),
    heardOfPress: () => look.steps.heardOfPress(),
    settled: (key, home) => shownOf(key, home)?.settled(cx),
    changed: () => cx.notify(),
    changeWaits: () => look.sight.changeWaits(),
    ended: (key, begunAt) => look.sight.readEnded(key, begunAt),
  }
}
