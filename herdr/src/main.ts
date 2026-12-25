import { View } from 'gpui-kit'
import type { Context, Element, FocusHandle } from 'gpui-kit'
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
import type { SessionKey } from '../../core/domain/session-tree'
import type { SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import type { Block, Button } from './blocks'
import { buttonEvents, hasField, reopenEvents } from './controller'
import { copied, firstMemory, type DrawMemory } from './draw-memory'
import { drawnFacts } from './drawn-facts'
import type { ReadHooks } from './entry-reads'
import { follow, keptBesidePanes, placementOf, splitPaneOf, tabOf } from './follow'
import { CodexDaemonAnswers } from './codex-daemon'
import type { Followed, PageFollowed } from './follow'
import { KeyMoves } from './key-moves'
import { CollapseSaves } from './collapse'
import type { SessionPage, PagePane } from './session-page'
import { openField, typeAhead, type OpenField } from './paint-field'
import { PanePages } from './pane-pages'
import { PaneSight, cameBack, hide, lookAtPane, readAtRest, readHooksOf } from './pane-sight'
import { RefusalNotice } from './refusal-notice'
import type { HomeKey } from './session-homes'
import { SessionStore } from './session-store'
import type { LookContext } from './look-presses'
import type { PaneContext } from './paint-context'
import { PaneWidth } from './pane-width'
import { ListScroll } from './paint-list'
import { paintEnvOf, workOutPage, type DrawnKeys, type DrawnOn } from './paint-scope'
import type { TypedKey } from './paint-screen'
import { PaneSteps, type PageWork } from './paint-steps'
import { ScopeController } from './scope-controller'
import type { ScopedList } from './scoped-list'
import { PressQueue } from './press-queue'
import { herdrIo } from './io'
import { LastSession } from './last-session'
import type { HereIo } from './run-here'
import { LookReports } from './look-reports'
import { isPaneShown, isTabInFront, ownPaneId } from './status-look'
import { checkingOf, startBackground, type ShownGroup } from './background'
import { startPanelRequests } from './panel-requests'
import { labelOwnPanel } from './own-panel-label'
import { terminalRecordsOf } from './terminal-records'

const { queueIo, hereIo, run: herdrRun, placeOn } = herdrIo({ exec, hc, readTextFile, writeTextFile, home, appHome })

const isChecking = checkingOf(herdr)

const focusedTerminal = () => focused()?.terminal ?? null

export default class Inbox extends View implements PagePane {
  static store = new SessionStore()
  tab: string | null = null
  last: string | null = null
  pane: string | undefined = undefined
  /** What runs on the terminal the look follows. */
  atTerminal: Followed = { is: 'no-terminal' }
  readonly idleQueue = new PressQueue(queueIo)
  paneWidth = Infinity
  width = new PaneWidth(herdr, () => this.pane, isChecking)
  listHeight: number | null = null
  input: OpenField | null = null
  focus: FocusHandle | null = null
  /** Whether the open field went while the person typed in it, so the keys still coming were meant for it. */
  isFieldLost = false
  readonly sight = new PaneSight()
  /** Whether the person changed terminals since the last draw. */
  private isMoved = false
  private readonly lastSession = new LastSession()
  /** The row the person pressed Reply on, until its field is made. */
  private replyDue: string | null = null
  /** When the person last pressed a key or clicked in the look, which lets the rows it moves grow at once. */
  movedAt = 0
  notice = new RefusalNotice()
  readonly steps = new PaneSteps({
    prepare: cx =>
      this.scopes.provider.summarizePressed() ||
      this.shownNext.page.prepareForStep(cx) ||
      this.drawn.fetched.preparePart(Date.now()),
    workOut: (cx, isShort) => this.workOut(cx, isShort),
    facts: () => drawnFacts(herdr, !!this.focus?.is_focused()),
    focused: focusedTerminal,
    isChecking,
    sight: this.sight,
    hide: () => hide(this),
    cameBack: cx => cameBack(this, cx),
  })
  private readonly keyMoves = new KeyMoves(this)
  look = new LookReports()
  codexDaemon = new CodexDaemonAnswers(herdrRun)
  collapses = new CollapseSaves()
  scroll: ListScroll | null = null
  scopes: ScopeController = new ScopeController(placeOn, {
    onField: isMove => this.syncInput(isMove, true),
    onMoved: isPress => this.moved(Date.now(), isPress),
    onRefused: (blockId, reason) => this.refused(blockId, reason),
    readHooks: cx => this.readHooks(cx),
    hasPage: homeKey => this.shownNext.kept.has(homeKey),
    store: Inbox.store,
  })
  private readonly undrawn: DrawMemory = firstMemory(new PanePages(this))
  get drawn(): DrawMemory {
    return this.steps.onScreen?.memory ?? this.undrawn
  }

  /** The pages the next finished draw turns to, or null when none are waiting. */
  private coming: PanePages | null = null
  /** The pages the open field is for: `pages`, once `turned` has run. */
  private turnedTo = this.pages
  /** Whether the person chose a page or tab since the last finished draw. */
  private isPageChosen = false
  /** Whether the person typed on in the open field since the last finished draw, or since they chose a page. */
  private isTypedOn = false

  /** The pages of the last finished draw, which presses, keys and the text field act on. */
  get pages(): PanePages {
    return this.drawn.pages
  }

  get shownNext(): PanePages {
    return this.coming ?? this.pages
  }

  /** The pages for moves to change and the next draw to show. They become `pages` as a draw of them finishes. */
  nextPages(): PanePages {
    const latest = this.steps.page?.memory.pages ?? this.pages
    if (this.coming === null || this.coming === latest) this.coming = copied(latest)
    return this.coming
  }

  /** The page of the session on top, which has no entry on All. */
  get page(): SessionPage {
    return this.pages.page
  }

  /** What runs on the terminal of the page's session. */
  get followed(): PageFollowed {
    return this.pages.followed
  }

  init(_props: unknown, initCx: Context): void {
    const cx = this.steps.contextOf(initCx)
    this.focus = cx.focus_handle()
    this.scroll = new ListScroll(() => this.drawn.near)
    this.scopes.init(isChecking(), () => this.isOnScreen(), cx)
    startBackground(this, { isChecking, appHome, watchFolder }, cx)
    startPanelRequests(herdr, isChecking, cx)
    this.steps.init(initCx)
  }

  /** The blocks the last finished draw showed. */
  get blocks(): Block[] {
    return this.drawn.blocks
  }

  /** The Group tab the last finished draw showed, or null. */
  get shownGroup(): ShownGroup | null {
    return this.drawn.shownGroup
  }

  /** The view of `page` on screen, or null when the last finished draw showed another page. */
  viewDrawn(page: SessionPage): SessionView | null {
    return this.page === page ? this.drawn.view : null
  }

  isCurrent(page: SessionPage): boolean {
    return page === this.page || page === this.coming?.page
  }

  /** Whether the pane shows one of `page`'s own tabs. */
  private isDrawn(page: SessionPage): boolean {
    return page === this.page && this.pages.isInboxShown
  }

  private moved(now: number, isPress: boolean): void {
    this.movedAt = now
    if (!isPress) this.steps.moved()
    this.isFieldLost = false
    this.pages.moved()
    this.coming?.moved()
  }

  /** Runs the person's move to a page or tab, made on a draw of `place`. */
  movePage(place: string, move: (pages: PanePages) => void, cx: LookContext): void {
    const next = this.nextPages()
    if (next.place !== place) return
    move(next)
    this.isPageChosen = true
    this.isTypedOn = false
    this.replyDue = null
    this.isMoved = false
    this.movedAt = Date.now()
    this.steps.moved(true)
    this.isFieldLost = false
    this.notice.forget()
    cx.notify()
  }

  /**
   * Leaves the pages a finished draw turned from, with the field open there. When Herdr stops the look here, the next
   * draw to finish does it.
   */
  turned(cx: LookContext): void {
    const { pages, turnedTo: left } = this
    if (this.coming === pages) this.coming = null
    const isLatest = this.coming === null
    const isPageChosen = isLatest && this.isPageChosen
    pages.turned(left)
    this.checkField()
    const at = focusedTerminal()
    const isInTerminal = at !== null && at !== this.input?.terminal
    if (this.isMoved && isInTerminal && this.input?.owner !== this.fieldOwner) this.releaseField()
    const isHelpMove = isPageChosen && left.isHelpShown !== pages.isHelpShown
    const hasPaneKeys = this.focus?.is_focused() === true
    const hadKeys = this.input?.hasKeys === true || (hasPaneKeys && this.isTypedOn)
    const isCutOff = isPageChosen && this.isTypedOn && hadKeys && pages.typing === null
    if (isLatest) this.isTypedOn = false
    this.isFieldLost ||= isCutOff
    if (isHelpMove || isCutOff || this.isFieldStale()) {
      // GPUI cannot move focus during render.
      cx.timer.after(0, fieldCx => {
        this.syncInput(false, isPageChosen && !isCutOff, hadKeys)
        const isHelpTurn = isHelpMove && (hadKeys || hasPaneKeys)
        if (isHelpTurn && this.pages.isHelpShown) this.focus?.focus()
        else if (isHelpTurn) this.input?.state.focus()
        fieldCx.notify()
      })
    }
    this.turnedTo = pages
    this.keyMoves.turned(cx)
    if (!isLatest) return
    this.isMoved = false
    this.isPageChosen = false
  }

  /** Closes the field a finished draw has no place for, so it takes no keys unseen. Help covers a field and keeps it. */
  private checkField(): void {
    const { pages, input } = this
    const { typing } = pages
    const isLost =
      typing !== null && typing === this.drawn.typing && !pages.isHelpShown && !hasField(this.blocks, typing)
    if (isLost) pages.closeField()
    if (input !== null) input.isShown = !pages.isHelpShown && !this.isFieldStale()
  }

  /** Keeps the page and tab on screen, as when a field opens there after Herdr stopped the draw of another. */
  private stay(): void {
    const { pages } = this
    pages.stay(this.shownNext, this.drawn.lastDraw.tab)
    this.coming = copied(pages)
    this.isPageChosen = false
  }

  refused(blockId: string, reason: string): void {
    this.notice.note(blockId, reason, Date.now())
  }

  moving(page: SessionPage, now: number): void {
    if (this.isDrawn(page) && this.movedAt <= this.drawn.tracks.drawnAt)
      this.drawn.fetched.note(this, page.readSession, page.ui, now)
  }

  tookRead(page: SessionPage, now: number): void {
    if (this.isDrawn(page) && this.movedAt > this.drawn.tracks.drawnAt)
      this.drawn.fetched.note(this, page.readSession, page.ui, now)
  }

  /** A field that a read opens or closes waits for the next draw, since a read can land while the look draws. */
  applied(page: SessionPage, isPress: boolean, now: number): void {
    if (!this.isCurrent(page)) return
    this.moved(now, isPress)
    this.syncInput(true)
  }

  startOver({ homeKey }: SessionPage, tab: ShownTab): void {
    if (homeKey !== null && this.scroll) this.scroll.startOver(this.scroll.placeOf(homeKey, tab))
  }

  startSessionOver(homeKey: HomeKey): void {
    this.scroll?.startSessionOver(homeKey)
  }

  startHelpOver(): void {
    this.scroll?.startOver('help')
  }

  read(key: SessionKey, cx: LookContext, isCheck: boolean): void {
    this.scopes.provider.read(key, isCheck, cx, runCx => this.readHooks(runCx))
  }

  /** Tells the session page of each read of its session. */
  readHooks(cx: LookContext): ReadHooks {
    return readHooksOf(this, cx)
  }

  entered(page: SessionPage, cx: LookContext): void {
    readAtRest(this, page, cx)
  }

  /**
   * Holds the open field to the controller's: lets go of one it closed, giving the keys to the look, and opens the one
   * it opened, with its draft. The new field takes the keys on the person's own move, or when the look holds them.
   * `isByPerson` says the person closed the field, rather than its row or its session's file going. `takesKeys` says
   * whether the look takes the keys of a field that closes. Help covers a field, which then takes none.
   */
  syncInput(isMove: boolean, isByPerson = isMove, takesKeys = isByPerson || this.input?.hasKeys === true): void {
    const { page, list, typing, isHelpShown } = this.pages
    if (typing === null) this.replyDue = null
    if (!this.isFieldStale()) return
    const hadField = this.input !== null
    this.releaseField()
    if (typing === null) {
      if (!hadField || !takesKeys) return
      this.isFieldLost = !isByPerson
      return void this.focus?.focus()
    }
    // Herdr drops what a field's letters run once the view whose event opened it goes, as a row can.
    if (this.steps.isInRow) {
      this.focus?.focus()
      if (isMove) this.replyDue = typing
      return this.steps.hand(cx => {
        this.syncInput(isMove, isByPerson, takesKeys)
        cx.notify()
      })
    }
    const hasKeys = !isHelpShown && (isMove || this.focus?.is_focused() === true)
    const onEdit = () => void (this.isTypedOn = true)
    const hint = this.drawn.hints[typing]
    const { steps } = this
    this.input = openField({ rowId: typing, page, list, hint, onEdit, steps }, hasKeys, focusedTerminal)
    this.replyDue = null
    if (hasKeys) this.input.state.focus()
  }

  /** The page or list on screen, which owns its field. */
  private get fieldOwner(): SessionPage | ScopedList {
    return this.pages.list ?? this.page
  }

  /** Whether the field is not this page's. */
  private isFieldStale(): boolean {
    const { typing } = this.pages
    if (this.input === null) return typing !== null
    return this.input.rowId !== typing || this.input.owner !== this.fieldOwner
  }

  private releaseField(): void {
    if (this.input) this.steps.releaseOnceDrawn(this.input.close())
    this.input = null
  }

  isOnScreen(): boolean {
    const win = herdrWindow()
    return isPaneShown(this.pane, panes(), spaces(), win && { active: true }, this.tab)
  }

  isInFront(): boolean {
    return placementOf(props()).isOverlay ? isTabInFront(this.pane, panes(), spaces(), this.tab) : this.isOnScreen()
  }

  /** Shows the terminal's own session again when the person goes to another tab, whose terminals this pane does not follow. */
  checkTab(cx: PaneContext): void {
    this.steps.startHanded(cx)
    lookAtPane(this, focused()?.tab ?? null, cx)
  }

  /** Writes the look at the Status for its session's host once the pane stops showing it. */
  async checkLook(isClosing = false): Promise<void> {
    const { isInboxShown, page } = this.pages
    const isShown = !isClosing && isInboxShown && isPaneShown(this.pane, panes(), spaces(), herdrWindow(), this.tab)
    const { homeKey } = page
    const scrolledY =
      homeKey === null || !this.scroll ? 0 : this.scroll.scrolledY(this.scroll.placeOf(homeKey, 'overview'))
    await this.look.check(isShown, page, Date.now(), scrolledY)
  }

  close(): Promise<void> {
    this.width.close()
    this.steps.close()
    return this.checkLook(true)
  }

  /** Follows the terminal Herdr says to, and starts reading its session when that changes. */
  track(cx: PaneContext): void {
    if (!this.focus?.is_focused()) this.isFieldLost = false
    const placement = placementOf(props())
    const paneList = panes()
    const terminalRecords = terminalRecordsOf(terminals(), spaces())
    const ownPane = placement.pane ?? splitPaneOf(placement.beside, paneList, terminalRecords)
    const isBeside = placement.beside !== undefined
    const besidePane = isBeside ? ownPane : undefined
    const besidePanes = keptBesidePanes(herdr, paneList, besidePane, cx)
    this.tab = tabOf(placement, paneList, terminalRecords, besidePanes, focused()?.tab, this.tab)
    if (this.tab === null) {
      this.scopes.syncTerminals(terminalRecords, isChecking(), cx)
      return this.nextPages().sync(this.lastSession.key, false, Date.now(), cx)
    }
    const where = { focused: focused(), panes: paneList, terminals: terminalRecords }
    this.atTerminal = follow(where, this.tab, this.last, cli => this.codexDaemon.isOn(cli, Date.now(), cx))
    if (this.atTerminal.is !== 'no-terminal') {
      const { last } = this
      const isOther = this.atTerminal.terminal !== last
      this.isMoved ||= isOther && terminalRecords.some(({ address }) => address === last)
      this.last = this.atTerminal.terminal
    }
    this.lastSession.follow(this.atTerminal)
    this.scopes.syncTerminals(terminalRecords, isChecking(), cx, Date.now(), this.last)
    this.pane = ownPaneId(ownPane, paneList, this.tab, terminalRecords, this.last, { isBeside, current: this.pane })
    this.width.tracked(cx)
    labelOwnPanel(herdr, cx, placement, this.pane, this.tab, paneList, terminalRecords, this.last)
    if (this.isMoved) this.isPageChosen = false
    this.nextPages().sync(this.lastSession.key, this.isMoved, Date.now(), cx)
  }

  /** Gives the look the keys. */
  takeKeys(cx: LookContext): void {
    if (this.isFieldLost) cx.notify()
    this.isFieldLost = false
    this.focus?.focus()
  }

  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: LookContext): void {
    const { page, list, rows, view } = on
    const { does } = button
    if (does.is === 'type') this.stay()
    if (list) {
      list.handleButton(button, rows, cx, {
        focusTerminal: terminal => this.focusTerminal(terminal),
        hereIo,
        isAll: by.isAll,
      })
      if (this.pages.list !== list) list.leave()
      return
    }
    if (does.is === 'focusTerminal') return this.focusTerminal(page.entry?.terminal)
    if (does.is === 'copy') return page.queue.copies.copy(does, cx)
    const reopened = does.is === 'type' ? reopenEvents(this.blocks, page.ui, page.view, does.rowId) : []
    page.apply([...reopened, ...buttonEvents(does, page.ui, by.isKey ? 'key' : 'click', by.isAll)], cx, {
      button,
      view,
    })
  }

  /**
   * Takes a key as the draw `drawn` stands for shows it, so a key pressed before the next draw acts on what was drawn,
   * and the enter that sent a reply does nothing more. Once a draw leaves out the field the person types in, keys do
   * nothing until they press escape or click.
   */
  onKey(drawn: DrawnKeys, pressed: TypedKey, cx: PaneContext): void {
    const { page, list } = drawn
    const { keystroke: key } = pressed
    const isFieldClosing = this.input?.hasKeys === true && this.isFieldStale()
    if (isFieldClosing) return cx.stop_propagation()
    if (this.isFieldLost) {
      cx.stop_propagation()
      if (key !== 'escape') return
      this.isFieldLost = false
      this.pages.dropField(page)
      return cx.notify()
    }
    const typing = (list ? list.typing : this.pages.typingOn(page)) ?? drawn.typing
    const isReplyDue = typing !== null && typing === this.replyDue
    if (isReplyDue && typeAhead({ rowId: typing, page, list }, pressed, cx)) return cx.stop_propagation()
    if (!this.keyMoves.run(drawn, key, typing, cx)) this.isTypedOn ||= typing !== null
  }

  /** Gives focus to `terminal`, or the terminal the last finished draw followed. */
  focusTerminal(terminal?: string): void {
    const target = terminal ?? this.drawn.terminal
    if (target) run('pane.focus', { terminal: target })
  }

  /** What a press's opens and copies in the look that shows several sessions run with, on the clipboard of `cx`. */
  hereIo(projectFolder: string | null, machine: string | null, cx: LookContext): HereIo {
    return hereIo(projectFolder, machine, cx)
  }

  private *workOut(cx: PaneContext, isShort: boolean): PageWork {
    this.track(cx)
    return yield* workOutPage(this, paintEnvOf(theme(), settings()), cx, isShort)
  }

  render(cx: Context): Element {
    return this.steps.render(cx)
  }
}
