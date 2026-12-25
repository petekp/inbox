import type { SessionKey } from '../../core/domain/session-tree'
import type { UiState } from '../../core/view/ui-controller-types'
import { visible } from '../../core/view/ui-controller-tabs'
import type { ReadHooks } from './entry-reads'
import type { LookContext } from './look-presses'
import type { PanePages } from './pane-pages'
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
const APP_HIDDEN_PAGE_MS = 1_000
/** How long after a hidden page the next turn is any pane's. */
const UNUSED_TURN_MS = 3_000

/** How long the pages stay at rest for the reads that start as the pane comes back into sight or comes to a page. */
const LONGEST_READ_MS = 3_000

type AwaitedRead = SessionKey | 'every session'

/** A read the pages wait for, and since when. */
type Wait = { read: AwaitedRead; from: number }

/** Whether `ms` have passed since `at`. A clock that was set back counts as past. */
const isPast = (at: number, ms: number, now: number): boolean => Math.abs(now - at) >= ms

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
  /** The reads the pages wait for: of the page the pane came to, and of every session, for which only a list waits. */
  private awaited: Wait[] = []
  private isListShown = false
  /** Counts the times the pane came back into sight or came to a page, and names the last one a page at rest showed. */
  private returns = { made: 0, shown: 0 }
  private drawnAt = 0
  private isAway = false

  get isOut(): boolean {
    return this.state === 'out'
  }

  /** The pane asked Herdr to draw it, with a page worked out anew. */
  drawAsked(now: number): void {
    this.drawDueSince ??= now
    this.isPageDue = true
  }

  /** The person used the pane, so they see it, however late its draws are. */
  used(now: number): void {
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
    if (this.missedLooks >= (isInFront ? HIDDEN_LOOKS : 1)) this.state = 'out'

    return !isDrawDue && (isLeft || (this.isOut && isInFront))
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
      this.state = 'back'
      this.isPageDue = true
      this.returns.made += 1
    } else this.drawnAt = now
    return isBack
  }

  /**
   * Whether the hidden pane may work out a page now. The pane that waits longest goes first, or any pane once that one
   * let its turn pass, as when it was closed. A page from a time still to come was before the clock was set back.
   */
  takesHiddenPage(now: number): boolean {
    if (this.pageAt > now) this.pageAt = -Infinity
    if (!this.isOut || !isPast(this.pageAt, HIDDEN_PAGE_MS, now)) return false
    PaneSight.longestWaitFrom = Math.min(PaneSight.longestWaitFrom, this.pageAt)
    const isFirst = this.pageAt === PaneSight.longestWaitFrom || isPast(PaneSight.hiddenPageAt, UNUSED_TURN_MS, now)
    if (!isFirst || !isPast(PaneSight.hiddenPageAt, APP_HIDDEN_PAGE_MS, now)) return false
    this.pageAt = now
    PaneSight.hiddenPageAt = now
    PaneSight.longestWaitFrom = Infinity
    return true
  }

  /**
   * Has the pages stay at rest until `read`, just started, ends, for `LONGEST_READ_MS` at most. It takes the place of
   * an earlier wait of its kind, since the pane left that page or was hidden since.
   */
  readStarted(read: AwaitedRead, now: number): void {
    const isOfAll = (other: AwaitedRead) => other === 'every session'
    this.awaited = [...this.awaited.filter(wait => isOfAll(wait.read) !== isOfAll(read)), { read, from: now }]
    if (this.isOut) return
    this.state = 'back'
    this.returns.made += 1
  }

  /** Ends the wait for `read`. One that began before the wait says nothing of what the person came to. */
  readEnded(read: AwaitedRead, begunAt: number): void {
    this.stopWaiting(wait => wait.read === read && begunAt >= wait.from)
  }

  private stopWaiting(isOver: (wait: Wait) => boolean): void {
    const left = this.awaited.filter(wait => !isOver(wait))
    if (left.length === this.awaited.length) return
    this.awaited = left
    this.settle()
  }

  private get isWaiting(): boolean {
    return this.awaited.some(({ read }) => this.isListShown || read !== 'every session')
  }

  /** Lets pages move again once one at rest showed all that the reads found. */
  private settle(): void {
    const isShown = this.returns.shown === this.returns.made
    if (this.state === 'back' && isShown && !this.isPageDue && !this.isWaiting) this.state = 'in'
  }

  /**
   * For a page whose work begins, which shows a list of sessions or one session: whether it is drawn at rest, and what
   * to run once it is on screen.
   */
  pageBegins(now: number, isListShown: boolean): { isAtRest: boolean; shown: () => void } {
    const { made } = this.returns
    this.isPageDue = false
    this.isListShown = isListShown
    this.stopWaiting(wait => isPast(wait.from, LONGEST_READ_MS, now))
    if (this.state === 'in' && this.isWaiting) this.state = 'back'
    return {
      isAtRest: this.state !== 'in',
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
    return visible({ ...ui, newRows }, false, this.drawnAt)
  }
}

type Look = {
  sight: PaneSight
  tab: string | null
  /** The page on screen. */
  readonly page: SessionPage
  /** The pages the next draw shows. */
  readonly shownNext: PanePages
  nextPages(): PanePages
  isInFront(): boolean
  scopes: { refresh(cx: LookContext, ended: (begunAt: number) => void): void }
}

/** Has the hidden pane's page hold nothing for the person to see. */
export function hide({ sight, shownNext: { page } }: Pick<Look, 'sight' | 'shownNext'>): void {
  page.ui = sight.hiddenUi(page.ui)
}

/** Takes a look at whether the person sees the pane, whose tab shows its own terminal's session again once they go to another. */
export function lookAtPane(look: Look, focusedTab: string | null, cx: LookContext): void {
  const { sight, tab } = look
  if (sight.looked(look.isInFront())) cx.notify()
  if (sight.isOut && look.shownNext.page.ui.isVisible) hide(look)
  if (focusedTab === null || tab === null || !sight.wentAway(tab, focusedTab)) return
  look.nextPages().leaveTab(cx)
  cx.notify()
}

/**
 * Reads the session of `page`, and has it draw at rest what the read finds, since that changed before the person came.
 * The other sessions of a Group tab were read while the pane was in view, or are being read since it came back.
 */
export function readAtRest({ sight }: Pick<Look, 'sight'>, page: SessionPage, cx: LookContext): void {
  if (page.key !== null && page.read !== null) sight.readStarted(page.key, Date.now())
  page.load(cx, true)
}

/** Runs as the pane comes back into sight, before its next page is worked out. */
export function cameBack(look: Look, cx: LookContext): void {
  const { sight, shownNext, scopes } = look
  const now = Date.now()
  const { page } = shownNext
  const { opensOnAsks } = page.ui
  page.ui = { ...visible(sight.hiddenUi(page.ui), true, now), opensOnAsks }
  sight.readStarted('every session', now)
  cx.timer.after(0, own => {
    if (look.shownNext.list === null) readAtRest(look, look.shownNext.page, own)
    scopes.refresh(own, begunAt => sight.readEnded('every session', begunAt))
  })
}

/** Tells the session pages of the pane, and its sight, of each read of their sessions. */
export function readHooksOf(look: Pick<Look, 'sight' | 'page' | 'shownNext'>, cx: LookContext): ReadHooks {
  const shownOf = (key: SessionKey) => [look.page, look.shownNext.page].find(page => page.key === key)

  return {
    held: key => shownOf(key)?.took(cx),
    settled: key => shownOf(key)?.settled(cx),
    changed: () => cx.notify(),
    ended: (key, begunAt) => look.sight.readEnded(key, begunAt),
  }
}
