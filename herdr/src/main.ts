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
import type { UiEvent } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import { buttonEvents } from './controller'
import { copied, firstMemory, type DrawMemory } from './draw-memory'
import type { ReadHooks } from './entry-reads'
import { BESIDE_PANES_KEY, besidePanesOf, follow, placementOf, splitPaneOf, tabOf } from './follow'
import { CodexDaemonAnswers } from './codex-daemon'
import type { Followed, PageFollowed } from './follow'
import { keyMove } from './keys'
import { isEnterEdit } from './enter-edit'
import { CollapseSaves } from './collapse'
import type { SessionPage, PagePane } from './session-page'
import { PanePages } from './pane-pages'
import { RefusalNotice } from './refusal-notice'
import type { HomeKey } from './session-homes'
import type { LookContext } from './look-presses'
import { Redraw } from './redraw'
import { zoomOf } from './heights'
import { PaneWidth } from './pane-width'
import { ListScroll } from './paint-list'
import { renderInboxView, type DrawnKeys, type DrawnOn } from './paint-scope'
import { ScopeController } from './scope-controller'
import type { ScopedList } from './scoped-list'
import type { Theme } from './paint-theme'
import { PressQueue } from './press-queue'
import { herdrIo } from './io'
import { hostOf } from './machine'
import type { HereIo } from './run-here'
import { REPLY_FIELD_LINES } from '../../core/view/layout'
import { LookReports } from './look-reports'
import { isPaneShown, ownPaneId } from './status-look'
import { checkingOf, startBackground, type ShownGroup } from './background'
import { startPanelRequests } from './panel-requests'
import { labelOwnPanel } from './own-panel-label'
import { terminalRecordsOf } from './terminal-records'

const { queueIo, hereIo, run: herdrRun, placeOn } = herdrIo({ exec, hc, readTextFile, writeTextFile, home, appHome })

const isChecking = checkingOf(herdr)

/** The open text field. `hasKeys` says the person's keys go to it, rather than to a terminal. */
type OpenField = { rowId: string; owner: SessionPage | ScopedList; state: TextareaState; hasKeys: boolean }

export default class Inbox extends View implements PagePane {
  tab: string | null = null
  last: string | null = null
  pane: string | undefined = undefined
  /** What runs on the terminal the look follows. */
  atTerminal: Followed = { is: 'no-terminal' }
  readonly idleQueue = new PressQueue(queueIo)
  paneWidth = Infinity
  width = new PaneWidth(herdr, () => this.pane, isChecking)
  listHeight: number | null = null
  /** The open text field: its row, and the page or list the row is on, since sessions share row ids. */
  input: OpenField | null = null
  focus: FocusHandle | null = null
  /** Whether the open field went while the person typed in it, so the keys still coming were meant for it. */
  isFieldLost = false
  /** Whether the person was in another tab at the last look. */
  private isAway = false
  /** Whether the person changed terminals since the last finished draw. */
  private isMoved = false
  /** The session that ran last on the followed terminal, whose page stays once it ended. */
  private lastSession: { terminal: string; key: SessionKey } | null = null
  /** When the person last pressed a key or clicked in the look, which lets the rows it moves grow at once. */
  movedAt = 0
  notice = new RefusalNotice()
  redraw = new Redraw()
  look = new LookReports()
  codexDaemon = new CodexDaemonAnswers(herdrRun)
  collapses = new CollapseSaves()
  scroll: ListScroll | null = null
  scopes: ScopeController = new ScopeController(placeOn, {
    onField: isMove => this.syncInput(isMove, true),
    onMoved: () => this.moved(Date.now()),
    onRefused: (blockId, reason) => this.refused(blockId, reason),
    readHooks: (cx: Context) => this.readHooks(cx),
    hasPage: homeKey => (this.coming ?? this.pages).kept.has(homeKey),
  })
  drawn: DrawMemory = firstMemory(new PanePages(this))
  /** The pages the next finished draw turns to, or null when none are waiting. */
  private coming: PanePages | null = null
  /** The pages the open field is for: `pages`, once `turned` has run. */
  private turnedTo = this.pages
  /** Whether the person chose another page or tab since the last finished draw. */
  private isPageChosen = false

  /** The pages of the last finished draw, which presses, keys and the text field act on. */
  get pages(): PanePages {
    return this.drawn.pages
  }

  /** The pages for moves to change and the next draw to show. They become `pages` as a draw of them finishes. */
  nextPages(): PanePages {
    if (this.coming === null || this.coming === this.pages) this.coming = copied(this.pages)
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

  init(_props: unknown, cx: Context): void {
    this.focus = cx.focus_handle()
    this.scroll = new ListScroll()
    this.scopes.init(isChecking(), () => this.isOnScreen(), cx)
    startBackground(this, { isChecking, appHome, watchFolder }, cx)
    startPanelRequests(herdr, isChecking, cx)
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

  private moved(now: number): void {
    this.movedAt = now
    this.isFieldLost = false
    this.pages.moved()
    this.coming?.moved()
  }

  /** Runs a move between pages or tabs that the person made on a draw of `place`. */
  movePage(place: string, move: (pages: PanePages) => void, cx: LookContext): void {
    const next = this.nextPages()
    if (next.place !== place) return
    move(next)
    this.isPageChosen = true
    this.isMoved = false
    this.movedAt = Date.now()
    this.isFieldLost = false
    this.notice.forget()
    cx.notify()
  }

  /**
   * Leaves the pages a finished draw turned from, with the field open there. When Herdr stops the look here, the next
   * draw to finish does it.
   */
  turned(cx: Context): void {
    const { pages, turnedTo: left, isPageChosen } = this
    if (this.coming === pages) this.coming = null
    pages.turned(left)
    if (this.isMoved && this.input?.owner !== this.fieldOwner) this.releaseField()
    const isHelpMove = isPageChosen && left.isHelpShown !== pages.isHelpShown
    if (isHelpMove || this.isFieldStale()) {
      const hadKeys = this.input?.hasKeys ?? false
      // GPUI cannot move focus during render.
      cx.timer.after(0, fieldCx => {
        this.syncInput(false, isPageChosen, hadKeys)
        if (isHelpMove && this.pages.isHelpShown) this.focus?.focus()
        else if (isHelpMove) this.input?.state.focus()
        fieldCx.notify()
      })
    }
    this.turnedTo = pages
    this.isMoved = false
    this.isPageChosen = false
  }

  /** Keeps the page on screen, as when a field opens on it after Herdr stopped the draw of another. */
  private stay(): void {
    const { coming, pages } = this
    if (coming === null || coming === pages) return
    pages.stay(coming)
    this.coming = null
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
  applied(page: SessionPage, _events: readonly UiEvent[], isMove: boolean, now: number): void {
    if (!this.isCurrent(page) || !isMove) return
    this.moved(now)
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

  read(key: SessionKey, cx: Context, isCheck: boolean): void {
    this.scopes.provider.read(key, isCheck, cx, runCx => this.readHooks(runCx))
  }

  /** Tells the session page of each read of its session. */
  readHooks(cx: Context): ReadHooks {
    const shownOf = (key: SessionKey) => [this.page, this.coming?.page].find(page => page?.key === key)

    return {
      held: key => shownOf(key)?.took(cx),
      settled: key => shownOf(key)?.settled(cx),
      changed: () => cx.notify(),
    }
  }

  /**
   * Holds the open field to the controller's: lets go of one it closed, giving the keys to the look, and opens the one
   * it opened, with its draft. The new field takes the keys on the person's own move, or when the look holds them.
   * `isByPerson` says the person closed the field, rather than its row or its session's file going. The keys then stay
   * where they are, unless `hadKeys` says the field held them.
   */
  syncInput(isMove: boolean, isByPerson = isMove, hadKeys = this.input?.hasKeys ?? false): void {
    const { page, list } = this.pages
    const owner = this.fieldOwner
    const typing = this.typingNow
    if (!this.isFieldStale()) return
    const hadField = this.input !== null
    this.releaseField()
    if (typing === null) {
      if (!hadField || !(isByPerson || hadKeys)) return
      this.isFieldLost = !isByPerson
      return void this.focus?.focus()
    }
    const state = TextareaState.new({
      placeholder: (list ? list.typingHint : this.drawn.hints[typing]) ?? '',
      value: list ? (list.drafts.get(typing) ?? '') : (page.ui.drafts[typing]?.text ?? ''),
    })
    state.set_auto_grow(1, REPLY_FIELD_LINES)
    const edited = (value: string, cx: Context) => {
      if (list) list.editDraft(typing, value, cx)
      else page.apply([{ type: 'edit-draft', id: typing, text: value }], cx)
    }
    let text = state.value()
    let before = text
    state.on('change', (_e, cx) => {
      before = text
      text = state.value()
      edited(text, cx)
    })
    state.on('submit', (e, cx) => {
      if (e.shift) return
      if (isEnterEdit(before, text)) {
        text = before
        state.set_value(before)
        edited(text, cx)
      }
      if (list) list.sendDraft(typing, cx)
      else page.apply(buttonEvents({ is: 'send', rowId: typing }, page.ui, 'key'), cx)
    })
    const input = { rowId: typing, owner, state, hasKeys: isMove || this.focus?.is_focused() === true }
    state.on('focus', () => void (input.hasKeys = true))
    state.on('blur', () => void (input.hasKeys = false))
    this.input = input
    if (input.hasKeys) state.focus()
  }

  private get typingNow(): string | null {
    const { page, list } = this.pages
    return list ? list.typing : this.pages.typingOn(page)
  }

  /** The page or list on screen, which owns the field open on it. */
  private get fieldOwner(): SessionPage | ScopedList {
    return this.pages.list ?? this.page
  }

  /** Whether the open text field is not the one the page has open. */
  private isFieldStale(): boolean {
    const typing = this.typingNow
    if (this.input === null) return typing !== null
    return this.input.rowId !== typing || this.input.owner !== this.fieldOwner
  }

  private releaseField(): void {
    this.input?.state.release()
    this.input = null
  }

  isOnScreen(): boolean {
    const win = herdrWindow()
    return isPaneShown(this.pane, panes(), spaces(), win && { active: true }, this.tab)
  }

  /** Shows the terminal's own session again when the person goes to another tab, whose terminals this pane does not follow. */
  checkTab(cx: LookContext): void {
    const at = focused()
    if (at === null || this.tab === null) return
    const wasAway = this.isAway
    this.isAway = at.tab !== this.tab
    if (!this.isAway || wasAway) return
    this.nextPages().leaveTab(cx)
    cx.notify()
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
    this.redraw.close()
    return this.checkLook(true)
  }

  /** Follows the terminal Herdr says to, and starts reading its session when that changes. */
  track(cx: Context): void {
    if (!this.focus?.is_focused()) this.isFieldLost = false
    const placement = placementOf(props())
    const paneList = panes()
    const terminalRecords = terminalRecordsOf(terminals(), spaces())
    const ownPane = placement.pane ?? splitPaneOf(placement.beside, paneList, terminalRecords)
    const isBeside = placement.beside !== undefined
    const besidePane = isBeside ? ownPane : undefined
    const { shared, setShared } = herdr as Partial<Pick<typeof herdr, 'shared' | 'setShared'>>
    const beside = besidePanesOf(shared?.(BESIDE_PANES_KEY), paneList, besidePane)
    if (beside.isChanged && setShared) cx.spawn(async () => setShared(BESIDE_PANES_KEY, beside.listed))
    this.tab = tabOf(placement, paneList, terminalRecords, beside.listed, focused()?.tab, this.tab)
    if (this.tab === null) {
      this.scopes.syncTerminals(terminalRecords, isChecking(), cx)
      return this.nextPages().sync(this.followedKey, false, Date.now(), cx)
    }
    const where = { focused: focused(), panes: paneList, terminals: terminalRecords }
    this.atTerminal = follow(where, this.tab, this.last, cli => this.codexDaemon.isOn(cli, Date.now(), cx))
    if (this.atTerminal.is !== 'no-terminal') {
      const { last } = this
      const isOther = this.atTerminal.terminal !== last
      this.isMoved ||= isOther && terminalRecords.some(({ address }) => address === last)
      this.last = this.atTerminal.terminal
    }
    this.noteSession()
    this.scopes.syncTerminals(terminalRecords, isChecking(), cx, Date.now(), this.last)
    this.pane = ownPaneId(ownPane, paneList, this.tab, terminalRecords, this.last, { isBeside, current: this.pane })
    this.width.tracked(cx)
    labelOwnPanel(herdr, cx, placement, this.pane, this.tab, paneList, terminalRecords, this.last)
    if (this.isMoved) this.isPageChosen = false
    this.nextPages().sync(this.followedKey, this.isMoved, Date.now(), cx)
  }

  /** The session on the terminal the look follows, or the one that ended there while the look followed it, or null. */
  private get followedKey(): SessionKey | null {
    return this.lastSession?.key ?? null
  }

  private noteSession(): void {
    const at = this.atTerminal
    const terminal = at.is === 'no-terminal' ? null : at.terminal
    const isOtherAgent = at.is === 'no-inbox' && at.isCodexOnSharedDaemon === true
    if (at.is === 'session')
      this.lastSession = { terminal: at.terminal, key: sessionKeyOf('herdr', hostOf(at.machine), at.sessionId) }
    else if (terminal !== this.lastSession?.terminal || isOtherAgent) this.lastSession = null
  }

  /** Gives the look the keys. */
  takeKeys(cx: Context): void {
    if (this.isFieldLost) cx.notify()
    this.isFieldLost = false
    this.focus?.focus()
  }

  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: Context): void {
    const { page, list } = on
    const { does } = button
    if (does.is === 'type') this.stay()
    if (list) {
      list.handleButton(button, cx, {
        focusTerminal: terminal => this.focusTerminal(terminal),
        hereIo: (projectFolder, machine) => this.hereIo(projectFolder, machine, cx),
        isAll: by.isAll,
      })
      if (this.pages.list !== list) list.leave()
      return
    }
    if (does.is === 'focusTerminal') return this.focusTerminal(page.entry?.terminal)
    if (does.is === 'copy') return page.queue.copies.copy(does, cx)
    page.apply(buttonEvents(does, page.ui, by.isKey ? 'key' : 'click', by.isAll), cx, button)
  }

  /**
   * Takes a key as the draw `drawn` stands for shows it, so a key pressed before the next draw acts on what was drawn,
   * and the enter that sent a reply does nothing more. Once a draw leaves out the field the person types in, keys do
   * nothing until they press escape or click.
   */
  onKey(drawn: DrawnKeys, key: string, cx: Context): void {
    const { page, list, isHelpShown } = drawn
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
    const move = keyMove(key, drawn.tabs, drawn.blocks, typing, isHelpShown)
    if (move === null) return
    cx.stop_propagation()
    const { place } = drawn
    if (move.is === 'help') this.movePage(place, pages => pages.toggleHelp(cx), cx)
    else if (move.is === 'back') this.movePage(place, pages => pages.back(cx), cx)
    else if (move.is === 'open') this.movePage(place, pages => pages.open(move.key, cx), cx)
    else if (move.is === 'leave') this.focusTerminal()
    else if (move.is === 'press') this.pressButton(drawn, move.button, { isKey: true, isAll: false }, cx)
    else if (move.is === 'tab') this.movePage(place, pages => pages.pick(move.tab, cx), cx)
    else if (list) list.apply(move.event, cx)
    else page.apply([move.event], cx)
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
