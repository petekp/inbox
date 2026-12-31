import type { SessionKey, TreeNode } from '../../core/domain/session-tree'
import { hasCoordinatorPage } from '../../core/view/coordinator-page'
import type { SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { writingOn } from '../../core/view/timing'
import { hasWaitingAsk, isTabLetGo, shownTab } from '../../core/view/ui-controller-tabs'
import type { UiState } from '../../core/view/ui-controller-types'
import type { CachedSession } from './cached-session'
import { isSessionChange } from './files'
import type { LookContext } from './look-presses'
import type { PaneSight } from './pane-sight'
import { isPast, LONGEST_READ_MS } from './read-wait'
import type { Sessions } from './scope'

type RunAsks = NonNullable<UiState['host']['runAsks']>

type Pane = {
  scopes: {
    provider: { entryOf(key: SessionKey): CachedSession | undefined }
    /** The rows of the sessions that session `key` runs, which own the text field open on one of them. */
    runBy(key: SessionKey): { readonly typing: string | null }
  }
  sight: Pick<PaneSight, 'isArrangedAgain'>
}

/** The live sessions `node` runs, at any depth. The ones an ended session left behind count too. */
const liveUnder = (node: TreeNode): SessionKey[] =>
  node.children.flatMap(child => [
    ...(child.summary.state === 'ended' ? [] : [child.summary.sessionKey]),
    ...liveUnder(child),
  ])

/** The session's view with the presses this pane draws applied. */
const shownViewOf = ({ pressed, readable, view }: CachedSession): SessionView | null =>
  pressed !== null && pressed.read === readable ? pressed.view : view

/** Whether the pane has yet to draw rows of what was last read of the session, as when another pane read it first. */
const isUnheard = ({ stored, summarized }: CachedSession): boolean => summarized !== stored.revision

/** Whether a row waits in Asks of the sessions that session `key` runs. */
function runAsksOf(
  key: SessionKey,
  { tree, unread }: Sessions,
  entryOf: Pane['scopes']['provider']['entryOf'],
): RunAsks {
  const node = tree.byKey.get(key)
  const keys = node ? liveUnder(node) : []
  const entries = keys.flatMap(key => entryOf(key) ?? [])
  const isWaitingIn = (entry: CachedSession) => {
    const view = isUnheard(entry) ? null : shownViewOf(entry)
    return view !== null && hasWaitingAsk(view)
  }
  if (entries.some(isWaitingIn)) return 'waiting'

  return keys.some(key => unread.includes(key)) || entries.some(isUnheard) ? 'unread' : 'none'
}

/** What the reads of a hidden page's run sessions use of the pane. */
export type RunsLook = {
  scopes: Pick<Pane['scopes'], 'provider'>
  shownNext: { sessions: Pick<Sessions, 'tree'>; page: { key: SessionKey | null } }
  /** Whether the look is on screen, whether or not Herdr's window has focus. An overlay is over a zoomed pane too. */
  isOnScreen(): boolean
  read(key: SessionKey, cx: LookContext, isCheck: boolean): void
}

/**
 * Reads the sessions that the page's session runs and whose files are among `changed`, while the pane is hidden and
 * nothing else reads them, so that the page can choose its tab before the person comes back.
 */
export function readRunsUnseen(look: RunsLook, changed: readonly string[], appHome: string, cx: LookContext): void {
  const { page, sessions } = look.shownNext
  const node = page.key === null ? undefined : sessions.tree.byKey.get(page.key)
  if (node === undefined || look.isOnScreen()) return
  for (const key of liveUnder(node)) {
    const entry = look.scopes.provider.entryOf(key)
    const isChanged = entry?.machine === null && isSessionChange(changed, appHome, entry.sessionId)
    if (isChanged) look.read(key, cx, true)
  }
}

/** What the choice reads and changes of its page. */
type OpeningPage = {
  ui: UiState
  readonly view: SessionView | null
  /** When the pane last came to the page. */
  readonly shownAt: number
  /** Whether what the page shows of its own session is final: its inbox, or why there is none. */
  readonly isOwnShown: boolean
  /** Scrolls `tab` to its top. */
  startOver(tab: ShownTab): void
}

/** What the pane knows of the page as it looks at its sessions. */
type Seen = {
  runsOthers: boolean
  runAsks: RunAsks
  isEveryRead: boolean
  /** Whether a text field is open on a row of a session the page's session runs. */
  isRunFieldOpen: boolean
  /** Whether the pane just came back into sight, so its pages can still take what the reads that begin then find. */
  isArrangedAgain: boolean
}

/** What the pane knows at `now` of the page of session `key`. */
export function seenAt(key: SessionKey | null, sessions: Sessions, pane: Pane, now: number): Seen {
  const runsOthers = key !== null && hasCoordinatorPage(sessions.tree, key)

  return {
    runsOthers,
    runAsks: runsOthers ? runAsksOf(key, sessions, k => pane.scopes.provider.entryOf(k)) : 'none',
    isEveryRead: sessions.unread.length === 0,
    isRunFieldOpen: key !== null && pane.scopes.runBy(key).typing !== null,
    isArrangedAgain: pane.sight.isArrangedAgain(now),
  }
}

/** Chooses the tab of a page nobody sees again, and gives whether that changed it. */
export function choosesAnew(
  pane: Pane & {
    shownNext: { sessions: Sessions; page: { key: SessionKey | null; ui: UiState; opening: OpeningTab } }
  },
  now: number,
): boolean {
  const { page, sessions } = pane.shownNext
  const { tab } = page.ui
  page.opening.sees(seenAt(page.key, sessions, pane, now), now)

  return page.ui.tab !== tab
}

/**
 * Chooses the tab a session's page opens on: Asks when a row waits there, else Status for a session that
 * runs others, else the controller's tab. The choice is made before the page draws a tab, and again while nobody sees
 * the page. Nothing changes it while the person looks.
 */
export class OpeningTab {
  /** Whether the session runs others, whose rows its tabs hold too. */
  runsOthers = false
  /**
   * Whether the tab the page starts from is chosen: Status once the session is known to run others. The page of one that
   * runs none keeps the controller's tab: that is settled once every session was read, or once the person types or moves
   * on the page.
   */
  isSettled = false
  /** Whether the person picked the tab since the page came into view, so the first read of its session moves nothing. */
  isPicked = false
  private runAsks: RunAsks = 'none'
  private isRunFieldOpen = false
  /** The tab the page goes back to when nothing waits by the time the person sees it again. */
  private tabLeft: ShownTab | null = null

  constructor(private readonly page: OpeningPage) {}

  get hostFacts(): Pick<UiState['host'], 'keepsTab' | 'runAsks'> {
    return { keepsTab: this.runsOthers, runAsks: this.runAsks }
  }

  /** Whether the controller can choose now, as every session the page lists was read or took too long. */
  get isDue(): boolean {
    return this.page.ui.isVisible && this.page.ui.opensOnAsks && this.runAsks !== 'unread'
  }

  /** Whether the page has no tab to draw yet at `now`. */
  isWaiting(now: number): boolean {
    const { ui, isOwnShown } = this.page
    const isUnread = this.runAsks === 'unread' || !isOwnShown
    return this.runsOthers && ui.isVisible && ui.opensOnAsks && isUnread && this.isJustCome(now)
  }

  /** The person picks a tab, which no read then moves. */
  pick(): void {
    this.isSettled = true
    this.isPicked = true
    this.page.ui = { ...this.page.ui, opensOnAsks: false }
  }

  /** Whether the person writes on the page, on a row of its own session or of one that session runs. */
  private get isWriting(): boolean {
    return this.isRunFieldOpen || writingOn(this.page.ui) !== null
  }

  private isJustCome(now: number): boolean {
    return !isPast(this.page.shownAt, LONGEST_READ_MS, now)
  }

  /** Takes what the pane knows of the sessions at `now`. */
  sees({ runsOthers, runAsks, isEveryRead, isRunFieldOpen, isArrangedAgain }: Seen, now: number): void {
    const { page } = this
    this.isRunFieldOpen = isRunFieldOpen
    const isJustCome = this.isJustCome(now)
    const isOver = page.isOwnShown && !isJustCome && !isArrangedAgain
    if ((isOver || this.isWriting) && page.ui.opensOnAsks) page.ui = { ...page.ui, opensOnAsks: false }
    this.runsOthers = runsOthers
    const whileUnknown = isJustCome ? runAsks : isArrangedAgain ? 'unread' : 'none'
    this.runAsks = !runsOthers ? 'none' : runAsks === 'waiting' ? runAsks : whileUnknown
    this.tellController()
    this.settle(isEveryRead)
    if (page.ui.isVisible) this.tabLeft = null
    else this.chooseUnseen(now)
    const isWithoutView = page.view === null && page.isOwnShown
    if (isWithoutView && this.isDue) this.chooseWithoutView(now)
  }

  /** Changes the page's state only for new facts, since a draw keeps the view built for the same state. */
  private tellController(): void {
    const { page, hostFacts } = this
    const { host } = page.ui
    const isTold = host.keepsTab === hostFacts.keepsTab && host.runAsks === hostFacts.runAsks
    if (!isTold) page.ui = { ...page.ui, host: { ...host, ...hostFacts } }
  }

  private settle(isEveryRead: boolean): void {
    const { page, runsOthers, isWriting } = this
    if (this.isSettled) return
    if (runsOthers && !isWriting) page.ui = { ...page.ui, tab: 'overview', isOpening: false, opensOnAsks: true }
    this.isSettled = runsOthers || isEveryRead || isWriting
  }

  private get isAskWaiting(): boolean {
    const { view } = this.page
    return this.runAsks === 'waiting' || (view !== null && hasWaitingAsk(view))
  }

  /** Has the page come back on the right tab, since Herdr shows its last picture before it draws again. */
  private chooseUnseen(now: number): void {
    const { ui } = this.page
    const isKept = !isTabLetGo(ui, now) || ui.isHelpShown || this.isWriting
    if (isKept) return
    this.isPicked = false
    this.tabLeft ??= this.runsOthers ? 'overview' : ui.tab
    this.show(this.isAskWaiting ? 'needsYou' : this.tabLeft, now)
  }

  /** For a session whose inbox can't be read, whose page still lists the rows of the sessions it runs. */
  private chooseWithoutView(now: number): void {
    if (this.isAskWaiting) this.show('needsYou', now)
    this.page.ui = { ...this.page.ui, opensOnAsks: false }
  }

  private show(tab: ShownTab, now: number): void {
    const { page } = this
    if (tab === page.ui.tab) return
    page.ui = shownTab(page.ui, tab, now)
    page.startOver(tab)
  }
}
