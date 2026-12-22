import { View } from 'gpui-kit'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import { TextareaState } from 'gpui-base'
import {
  appHome,
  exec,
  focused,
  hc,
  home,
  panes,
  props,
  readTextFile,
  run,
  settings,
  spaces,
  terminals,
  theme,
  watchFolder,
  window as herdrWindow,
  writeTextFile,
} from 'herdr'
import * as herdr from 'herdr'
import { sessionKeyOf, type SessionKey } from '../../core/domain/session-tree'
import type { SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { Block } from './blocks'
import { HERDR_LOOK, buttonEvents } from './controller'
import { firstMemory, type DrawMemory } from './draw-memory'
import type { ReadHooks } from './entry-reads'
import { BESIDE_PANES_KEY, besidePanesOf, follow, placementOf, splitPaneOf, tabOf } from './follow'
import { CodexDaemonAnswers } from './codex-daemon'
import type { Followed } from './follow'
import { handleMainKey } from './main-keys'
import { isEnterEdit } from './enter-edit'
import { isPinnedScope } from './scope'
import { CollapseSaves } from './collapse'
import { SessionPage, keptPages, type PagePane } from './session-page'
import type { HomeKey } from './session-homes'
import { Redraw } from './redraw'
import { zoomOf } from './heights'
import { PaneWidth } from './pane-width'
import { ListScroll } from './paint-list'
import { renderInboxView, type DrawnKeys } from './paint-scope'
import { ScopeController } from './scope-controller'
import type { Theme } from './paint-theme'
import { PressQueue } from './press-queue'
import { herdrIo } from './io'
import { hostOf } from './machine'
import type { HereIo } from './run-here'
import { REPLY_FIELD_LINES } from '../../core/view/layout'
import { LookReports } from './look-reports'
import { isPaneShown, ownPaneId } from './status-look'
import { checkingOf, startBackground } from './background'
import { startPanelRequests } from './panel-requests'
import { labelOwnPanel } from './own-panel-label'

const { queueIo, hereIo, run: herdrRun, placeOn } = herdrIo({ exec, hc, readTextFile, writeTextFile, home, appHome })

const isChecking = checkingOf(herdr)

export default class Inbox extends View implements PagePane {
  tab: string | null = null
  last: string | null = null
  pane: string | undefined = undefined
  followed: Followed = { is: 'no-terminal' }
  /** Whether the pane showed All or a fleet since it last drew its own session. The look reads nothing meanwhile. */
  isReadPaused = false
  readonly idleQueue = new PressQueue(queueIo)
  drawn: DrawMemory = firstMemory(new SessionPage(null, this))
  /** Every page kept, the one on screen included. */
  pages: ReadonlyMap<HomeKey, SessionPage> = new Map()
  /** The page the next finished draw turns to, or null when it stays on `page`. */
  private coming: SessionPage | null = null
  /** The page brought into view last, or null once a Group or All page covers it. */
  private entered: SessionPage | null = null
  /** The page the look's field and scroll positions are for, which is `page` once `turned` has run, and the one before it. */
  private turnedTo = this.page
  private leftPage = this.page
  paneWidth = Infinity
  width = new PaneWidth(herdr, () => this.pane, isChecking)
  listHeight: number | null = null
  input: { rowId: string; state: TextareaState } | null = null
  focus: FocusHandle | null = null
  /** When the person last pressed a key or clicked in the look, which lets the rows it moves grow at once. */
  movedAt = 0
  /** The view `track` settled on for this draw, or null when it settled none. */
  shownView: ReturnType<ScopeController['viewFor']> | null = null
  redraw = new Redraw()
  look = new LookReports()
  codexDaemon = new CodexDaemonAnswers(herdrRun)
  collapses = new CollapseSaves()
  scroll: ListScroll | null = null
  scopes: ScopeController = new ScopeController(
    placeOn,
    {
      isSessionTyping: () => this.page.ui.typing !== null,
      onPin: () => this.syncInput(false),
      onField: isMove => this.syncInput(isMove),
      onMoved: () => {
        this.movedAt = Date.now()
      },
      readHooks: (cx: Context) => this.readHooks(cx),
      hasPage: homeKey => this.pages.has(homeKey),
    },
    this,
  )

  init(_props: unknown, cx: Context): void {
    this.focus = cx.focus_handle()
    this.scroll = new ListScroll()
    this.scopes.init(props(), isChecking(), () => this.isOnScreen(), cx)
    startBackground(this, { isChecking, appHome, watchFolder }, cx)
    startPanelRequests(herdr, isChecking, cx)
  }

  /**
   * The session page the last finished draw showed, or the one a Group or All page covers. Herdr can stop a draw and
   * keep the tree before it on screen, so the pane turns to another page only as the draw of it finishes.
   */
  get page(): SessionPage {
    return this.drawn.page
  }

  /** The session page a draw shows. */
  get pageToDraw(): SessionPage {
    return this.coming ?? this.page
  }

  /** The blocks the last finished draw showed. */
  get blocks(): Block[] {
    return this.drawn.blocks
  }

  /** The view of `page` on screen, or null when the last finished draw showed another page. */
  viewDrawn(page: SessionPage): SessionView | null {
    return this.drawn.page === page ? this.drawn.view : null
  }

  isCurrent(page: SessionPage): boolean {
    return page === this.page || page === this.coming
  }

  moving(page: SessionPage, now: number): void {
    if (page === this.page && this.movedAt <= this.drawn.tracks.drawnAt)
      this.drawn.fetched.note(this, page.readSession, page.ui, now)
  }

  tookRead(page: SessionPage, now: number): void {
    if (page === this.page && this.movedAt > this.drawn.tracks.drawnAt)
      this.drawn.fetched.note(this, page.readSession, page.ui, now)
  }

  applied(page: SessionPage, events: readonly UiEvent[], isMove: boolean, now: number): void {
    if (!this.isCurrent(page)) return
    if (isMove) this.movedAt = now
    if (events.some(e => e.type === 'show-help' && e.isShown)) this.startOver('help')
    if (page === this.page && events.some(e => e.type === 'open-field')) this.scopes.stayOnScreen()
    this.syncInput(isMove)
  }

  startOver(place: ShownTab | 'help'): void {
    this.scroll?.startOver(place)
  }

  read(key: SessionKey, cx: Context, isCheck: boolean): void {
    this.scopes.provider.read(key, isCheck, cx, runCx => this.readHooks(runCx))
  }

  /** Tells the session page of each read of its session, unless the pane shows a Group or All page over it. */
  readHooks(cx: Context): ReadHooks {
    const shownOf = (key: SessionKey) => (!this.isReadPaused && this.pageToDraw.key === key ? this.pageToDraw : null)

    return {
      held: key => shownOf(key)?.took(cx),
      settled: key => shownOf(key)?.settled(cx),
      changed: () => cx.notify(),
    }
  }

  /**
   * Holds the open field to the controller's: lets go of one it closed, giving the keys to the look, and opens the one
   * it opened, with its draft. The new field takes the keys on the person's own move, or when the look holds them. A page
   * about to be left while a Group or All page covers it opens no field, since return would send a reply no one sees.
   */
  syncInput(isMove: boolean): void {
    const { page } = this
    const isZoomed = this.scopes.isPinned() || this.scopes.typing !== null
    const isPageCovered = this.coming !== null && this.drawn.view === null
    const typing = isZoomed ? this.scopes.typing : isPageCovered ? null : page.ui.typing
    if (this.input !== null && this.input.rowId === typing) return
    const hadField = this.input !== null
    this.releaseField()
    if (typing === null) return void (hadField && this.focus?.focus())
    const state = TextareaState.new({
      placeholder: (isZoomed ? this.scopes.typingHint : this.drawn.hints[typing]) ?? '',
      value: isZoomed ? (this.scopes.drafts.get(typing) ?? '') : (page.ui.drafts[typing]?.text ?? ''),
    })
    state.set_auto_grow(1, REPLY_FIELD_LINES)
    let text = state.value()
    let before = text
    state.on('change', (_e, cx) => {
      before = text
      text = state.value()
      if (isZoomed) this.scopes.editDraft(typing, text, cx)
      else page.apply([{ type: 'edit-draft', id: typing, text }], cx)
    })
    state.on('submit', (e, cx) => {
      if (e.shift) return
      if (isEnterEdit(before, text)) {
        text = before
        state.set_value(before)
        if (isZoomed) this.scopes.editDraft(typing, text, cx)
        else page.apply([{ type: 'edit-draft', id: typing, text }], cx)
      }
      if (isZoomed) this.scopes.sendDraft(typing, cx)
      else page.apply(buttonEvents({ is: 'send', rowId: typing }, page.ui, 'key'), cx)
    })
    this.input = { rowId: typing, state }
    if (isMove || this.focus?.is_focused()) state.focus()
  }

  private releaseField(): void {
    this.input?.state.release()
    this.input = null
  }

  /**
   * Leaves the page a finished draw turned from: closes its field without moving the keys, and starts the lists of the
   * new one at their tops. When Herdr stops a draw within this, the next draw to finish does it.
   */
  turned(): void {
    if (this.coming === this.page) this.coming = null
    const left = this.turnedTo
    if (left === this.page) return
    left.leave(Date.now())
    this.leftPage = left
    this.releaseField()
    this.scroll?.startAllOver()
    this.turnedTo = this.page
  }

  isPinned(): boolean {
    return this.scopes.isPinned()
  }

  isOnScreen(): boolean {
    const win = herdrWindow()
    return isPaneShown(this.pane, panes(), spaces(), win && { active: true }, this.tab)
  }

  /** Writes the look at the Status for its session's host once the pane stops showing it. */
  async checkLook(isClosing = false): Promise<void> {
    const ft = this.followed.is !== 'no-terminal' ? this.followed.terminal : null
    const isShown =
      !isClosing &&
      !this.scopes.isShowingZoomed(ft, Date.now()) &&
      isPaneShown(this.pane, panes(), spaces(), herdrWindow(), this.tab)
    const scrolledY = this.scroll?.scrolledY('overview') ?? 0
    await this.look.check(isShown, this.page, Date.now(), scrolledY)
  }

  close(): Promise<void> {
    this.width.close()
    this.redraw.close()
    return this.checkLook(true)
  }

  /** Follows the terminal Herdr says to, and starts reading its session when that changes. */
  track(cx: Context): void {
    this.shownView = null
    const placement = placementOf(props())
    const paneList = panes()
    const tabById = new Map<string, { name?: string; named?: boolean }>()
    for (const space of spaces()) {
      for (const tab of space.tabs as readonly { id: string; name?: string; named?: boolean }[]) {
        tabById.set(tab.id, tab)
      }
    }
    const terminalRecords = terminals().map(
      ({ address, parent, title, name, labels, program, foreground, state, report }) => {
        const tabId = labels?.['herdr.tab']
        const tab = tabId ? tabById.get(tabId) : undefined
        return {
          address,
          parent: typeof parent === 'string' ? parent : null,
          tabName: tab ? (tab.named ? (tab.name ?? null) : null) : undefined,
          title: typeof title === 'string' ? title : null,
          name: typeof name === 'string' ? name : null,
          labels,
          program,
          foreground,
          state,
          report,
        }
      },
    )
    const ownPane = placement.pane ?? splitPaneOf(placement.beside, paneList, terminalRecords)
    const isBeside = placement.beside !== undefined
    const besidePane = isBeside ? ownPane : undefined
    const { shared, setShared } = herdr as Partial<Pick<typeof herdr, 'shared' | 'setShared'>>
    const beside = besidePanesOf(shared?.(BESIDE_PANES_KEY), paneList, besidePane)
    if (beside.isChanged && setShared) cx.spawn(async () => setShared(BESIDE_PANES_KEY, beside.listed))
    this.tab = tabOf(placement, paneList, terminalRecords, beside.listed, focused()?.tab, this.tab)
    if (this.tab === null) return this.scopes.syncTerminals(terminalRecords, isChecking(), cx)
    const where = { focused: focused(), panes: paneList, terminals: terminalRecords }
    this.followed = follow(where, this.tab, this.last, cli => this.codexDaemon.isOn(cli, Date.now(), cx))
    if (this.followed.is !== 'no-terminal') this.last = this.followed.terminal
    this.scopes.syncTerminals(terminalRecords, isChecking(), cx, Date.now(), this.last)
    this.pane = ownPaneId(ownPane, paneList, this.tab, terminalRecords, this.last, { isBeside, current: this.pane })
    this.width.tracked(cx)
    labelOwnPanel(herdr, cx, placement, this.pane, this.tab, paneList, terminalRecords, this.last)
    this.shownView = this.viewNow()
    this.showPage(isPinnedScope(this.shownView.scope), cx)
    const recent = [this.page, this.pageToDraw, this.leftPage]
    this.pages = keptPages(this.pages, recent, p => this.listedOf(p) !== undefined)
  }

  /** The entry of the page's session while Herdr lists it under the app home the page was opened for. */
  private listedOf(page: SessionPage) {
    const listed = page.key === null ? undefined : this.scopes.provider.entryOf(page.key)
    return listed?.homeKey === page.homeKey ? listed : undefined
  }

  /** Brings the followed session's page into view for this draw, unless a Group or All page covers it. */
  private showPage(isCovered: boolean, cx: Context): void {
    for (const page of this.pages.values()) page.entry = this.listedOf(page) ?? page.entry
    this.isReadPaused = isCovered
    if (isCovered) {
      this.turnTo(null)
      this.entered = null
      return
    }
    const f = this.followed
    const entry =
      f.is === 'session'
        ? this.scopes.provider.entryOf(sessionKeyOf('herdr', hostOf(f.machine), f.sessionId))
        : undefined
    const homeKey = entry?.homeKey ?? null
    if (homeKey === this.page.homeKey) this.turnTo(null)
    else if (this.coming === null || this.coming.homeKey !== homeKey) {
      const kept = homeKey === null ? undefined : this.pages.get(homeKey)
      const page = kept ?? new SessionPage(entry ?? null, this, freshUi(HERDR_LOOK, this.page.ui.tab))
      page.shownAt = Date.now()
      if (homeKey !== null) this.pages = new Map(this.pages).set(homeKey, page)
      this.turnTo(page)
    }
    if (this.entered === this.pageToDraw) return
    this.pageToDraw.enter(cx)
    this.entered = this.pageToDraw
  }

  /** Has the next finished draw turn to `page`, or stay when null. A page no draw came to show is left again. */
  private turnTo(page: SessionPage | null): void {
    this.coming?.leave(Date.now())
    this.coming = page
  }

  /** The view for the terminal the look follows. */
  private viewNow() {
    const terminal = this.followed.is === 'no-terminal' ? null : this.followed.terminal
    return this.scopes.viewFor(terminal, Date.now())
  }

  showSessionTab(tab: ShownTab | null, cx: Context): void {
    const info = this.viewNow()
    if (tab !== null && info.isZoomed && info.focusedKey && info.footer.groupRootKey === info.focusedKey) {
      this.scopes.enterSingleSession(info.focusedKey, cx)
    } else if (this.scopes.isPinned()) {
      this.scopes.setScope({ kind: 'follow' }, cx)
    }
    const next = tab ?? this.page.ui.tab
    this.track(cx)
    this.syncInput(false)
    const page = this.pageToDraw
    if (page.viewAt(Date.now()) !== null) {
      page.apply([{ type: 'show-tab', tab: next }], cx)
    } else {
      page.ui = { ...page.ui, tab: next, isHelpShown: false }
      cx.notify()
    }
  }

  showGroupTab(rootKey: SessionKey, cx: Context): void {
    const info = this.viewNow()
    if (info.footer.isGroupActive && info.footer.groupRootKey === rootKey) {
      if (this.scopes.isHelpShown) this.scopes.toggleHelp(cx)
      return
    }
    const isSup = info.focusedKey === rootKey && info.footer.groupRootKey === rootKey
    this.scopes.enterGroup(rootKey, info.focusedKey, isSup, cx)
    this.syncInput(false)
  }

  showAllTab(cx: Context): void {
    if (this.scopes.scope.kind === 'all') {
      if (this.scopes.isHelpShown) this.scopes.toggleHelp(cx)
      return
    }
    this.scopes.setScope({ kind: 'all' }, cx)
    this.syncInput(false)
  }

  /** Takes a key as the draw `drawn` stands for shows it, so a key pressed before the next draw acts on what was drawn. */
  onKey(drawn: DrawnKeys, key: string, cx: Context): void {
    handleMainKey(key, drawn.tabs, drawn.blocks, this, drawn.page, cx, drawn.isZoomed, drawn.footer)
  }

  /** Gives focus to `terminal`, or the terminal the last finished draw followed. */
  focusTerminal(terminal?: string): void {
    const target = terminal ?? this.drawn.terminal
    if (target) run('pane.focus', { terminal: target })
  }

  /** What a press's opens and copies in the look that shows several sessions run with, on the clipboard of `cx`. */
  hereIo(projectFolder: string | null, machine: string | null, cx: Context): HereIo {
    return hereIo(projectFolder, machine, cx)
  }

  render(cx: Context): Element {
    this.redraw.starts(cx)
    this.track(cx)
    const t = theme() as Theme
    const mono = (theme() as { typography?: { mono?: string } }).typography?.mono ?? 'Menlo'
    return renderInboxView(this, { t, mono, zoom: zoomOf(settings()) }, cx)
  }
}
