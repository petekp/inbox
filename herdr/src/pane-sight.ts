import type { UiState } from '../../core/view/ui-controller-types'
import { visible } from '../../core/view/ui-controller-tabs'
import type { PaneContext } from './paint-context'
import type { PanePages } from './pane-pages'

/** How many looks in a row find a draw asked for and not made before the pane counts as hidden. One can fall in a stall. */
const HIDDEN_LOOKS = 2

/** How often one hidden pane works out a page, and how often any of them in the app does, since the app waits for each. */
const HIDDEN_PAGE_MS = 5_000
const APP_HIDDEN_PAGE_MS = 1_000

/** How long a list of sessions that comes back into sight stays at rest for its reads, which wait while it is hidden. */
const LONGEST_READ_MS = 3_000

/** Whether `ms` have passed since `at`. A clock that was set back counts as past. */
const isPast = (at: number, ms: number, now: number): boolean => Math.abs(now - at) >= ms

/**
 * Whether the person can see the pane. Herdr draws no hidden pane and does not say when it hides one, and as the pane
 * comes back Herdr shows the page last worked out. So a hidden pane still works out a page now and then, and every page
 * is at rest from when the pane was hidden until one worked out after it came back.
 */
export class PaneSight {
  private static hiddenPageAt = -Infinity
  private state: 'in' | 'out' | 'back' = 'in'
  private isDrawDue = false
  private missedLooks = 0
  private pageAt = -Infinity
  private readsUntil = -Infinity
  private drawnAt = -Infinity
  private isAway = false

  get isOut(): boolean {
    return this.state === 'out'
  }

  /** The pane asked Herdr to draw it. */
  drawAsked(): void {
    this.isDrawDue = true
  }

  /** Takes a look at whether Herdr shows the pane. Gives whether the pane, back in sight, still waits for a draw. */
  looked(isOnScreen: boolean): boolean {
    this.missedLooks = this.isDrawDue ? this.missedLooks + 1 : 0
    const isBack = this.isOut && isOnScreen && !this.isDrawDue
    if (!isOnScreen || this.missedLooks >= HIDDEN_LOOKS) this.state = 'out'

    return isBack
  }

  /** Whether the person went to another tab than the pane's since the last call. */
  wentAway(tab: string, focusedTab: string): boolean {
    const wasAway = this.isAway
    this.isAway = focusedTab !== tab
    return this.isAway && !wasAway
  }

  /** Runs as Herdr draws the pane. Gives whether it comes back into sight. */
  drew(now: number): boolean {
    this.isDrawDue = false
    this.missedLooks = 0
    const isBack = this.isOut
    if (isBack) this.state = 'back'
    else this.drawnAt = now
    return isBack
  }

  /** Whether the hidden pane may work out a page now. */
  takesHiddenPage(now: number): boolean {
    const isDue = isPast(this.pageAt, HIDDEN_PAGE_MS, now) && isPast(PaneSight.hiddenPageAt, APP_HIDDEN_PAGE_MS, now)
    if (!this.isOut || !isDue) return false
    this.pageAt = now
    PaneSight.hiddenPageAt = now
    return true
  }

  /** Has the pages stay at rest until the reads just started end, for `LONGEST_READ_MS` at most. */
  readsStarted(now: number): void {
    this.readsUntil = now + LONGEST_READ_MS
  }

  readsEnded(): void {
    this.readsUntil = -Infinity
  }

  /** For a page whose work begins: whether it is drawn at rest, and what to run once it is on screen. */
  pageBegins(now: number): { isAtRest: boolean; shown: () => void } {
    const isLast = this.state === 'back' && now >= this.readsUntil
    return {
      isAtRest: this.state !== 'in',
      shown: () => {
        if (isLast && this.state === 'back') this.state = 'in'
      },
    }
  }

  /**
   * `ui` while nobody sees its page: a row closed by now folds, and a new row the person has not seen keeps its title
   * tint until they do.
   */
  hiddenUi(ui: UiState, now: number): UiState {
    const newRows = Object.fromEntries(
      Object.entries(ui.newRows).map(([id, row]) => {
        const isUnseen = ui.isVisible && row.shownAt !== null && row.shownAt > this.drawnAt
        return [id, isUnseen ? { ...row, shownAt: null } : row]
      }),
    )
    return { ...ui, isVisible: false, newRows, shownSince: ui.shownSince === null ? null : now }
  }
}

/** Has the hidden pane's page hold nothing for the person to see. */
export function hide({ sight, shownNext: { page } }: Pick<Look, 'sight' | 'shownNext'>): void {
  page.ui = sight.hiddenUi(page.ui, Date.now())
}

/** `ui` as its page comes back into sight, on the tab the person left. */
const seenUi = (ui: UiState, now: number): UiState => ({
  ...visible({ ...ui, isVisible: false }, true, now),
  opensOnAsks: ui.opensOnAsks,
})

type Look = {
  sight: PaneSight
  tab: string | null
  /** The pages the next draw shows. */
  readonly shownNext: PanePages
  nextPages(): PanePages
  isOnScreen(): boolean
  scopes: { refresh(cx: PaneContext, ended: () => void): void }
}

/** Takes a look at whether the person sees the pane, whose tab shows its own terminal's session again once they go to another. */
export function lookAtPane(look: Look, focusedTab: string | null, cx: PaneContext): void {
  const { sight, tab } = look
  if (sight.looked(look.isOnScreen())) cx.notify()
  if (sight.isOut && look.shownNext.page.ui.isVisible) hide(look)
  if (focusedTab === null || tab === null || !sight.wentAway(tab, focusedTab)) return
  look.nextPages().leaveTab(cx)
  cx.notify()
}

/** Runs as the pane comes back into sight, before its next page is worked out. */
export function cameBack({ sight, shownNext, scopes }: Look, cx: PaneContext): void {
  const now = Date.now()
  const { page, list } = shownNext
  page.ui = seenUi(page.ui, now)
  if (list === null) return
  sight.readsStarted(now)
  cx.timer.after(0, own =>
    scopes.refresh(own, () => {
      sight.readsEnded()
      own.notify()
    }),
  )
}
