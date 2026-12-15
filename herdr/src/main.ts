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
import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import type { SessionView } from '../../core/view/session-view'
import { closed, opened } from '../../core/view/ui-controller-tabs'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiCommand, UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import { HERDR_LOOK, applyEvents, buttonEvents, hostFactsOf, NO_DRAW, isLookMove, keptLeft } from './controller'
import type { LastDraw, LeftSession } from './controller'
import type { TabCell } from './draw'
import type { ReadSession } from '../../core/remote/herdr-read'
import { BESIDE_PANES_KEY, besidePanesOf, follow, placementOf, splitPaneOf, tabOf } from './follow'
import { CodexDaemonAnswers } from './codex-daemon'
import type { Followed } from './follow'
import { handleMainKey } from './main-keys'
import { CollapseSaves } from './collapse'
import { NO_LINES_ABOVE } from './held-line'
import type { LinesAbove } from './held-line'
import { NO_TRACKS } from './tracks'
import { TabCounts } from './tab-counts'
import { scheduleWake } from './wake'
import { ReadGate, loadSession } from './reads'
import type { Held, Unreachable } from './reads'
import { SpentLeaves } from './spent-leaves'
import { BoxAims } from './box-aims'
import { InsetWraps } from './inset-wraps'
import { HeldFades } from './held-fades'
import type { Tracks } from './tracks'
import { Heights, zoomOf } from './heights'
import type { TimeLeft } from './time-left'
import { TAB_WORDS } from './paint-chrome'
import { MessageLook } from './paint-message'
import { ListScroll } from './paint-list'
import { renderInboxView } from './paint-scope'
import { ScopeController } from './scope-controller'
import type { Theme } from './paint-theme'
import { PressQueue } from './press-queue'
import { herdrIo } from './io'
import type { HereIo } from './run-here'
import { REPLY_FIELD_LINES } from '../../core/view/layout'
import { sendPress, settlePresses } from './look-presses'
import { FetchedReads } from './fetched'
import { ViewCache } from './view-cache'
import type { ShownPress } from '../../core/view/shown-press'
import { LookReports } from './look-reports'
import { isPaneShown, ownPaneId } from './status-look'
import { startBackground } from './background'
import { startPanelRequests } from './panel-requests'

const { queueIo, hereIo, run: herdrRun, placeOn } = herdrIo({ exec, hc, readTextFile, writeTextFile, home, appHome })

/**
 * Whether `herdr-app check` is loading the mod. Herdr apps before `checking()` have no such export, and a mod that
 * names a missing export in an import fails to load, so this reads it from the module.
 */
const isChecking = (): boolean => (herdr as { checking?: () => boolean }).checking?.() ?? false

type Timer = { cancel(): void }

type Read = Extract<ReadSession, { is: 'read' }>

export default class Inbox extends View {
  tab: string | null = null
  last: string | null = null
  pane: string | undefined = undefined
  followed: Followed = { is: 'no-terminal' }
  /** Whether the pane showed All or a fleet since it last drew its own session. The look reads nothing meanwhile. */
  isReadPaused = false
  sessionId: string | null = null
  place = placeOn(null)
  read: ReadSession | null = null
  unreachable: Unreachable | null = null
  reads = new ReadGate()
  /** The shared controller's state for the session shown. */
  ui: UiState = freshUi(HERDR_LOOK)
  /** When the look began showing the session, and whether its first read opened it. */
  shownAt = Date.now()
  isOpened = false
  paneWidth = Infinity
  listHeight: number | null = null
  /** The controller states of the sessions the look left, by session id, and their presses still out. */
  left: Record<string, LeftSession> = {}
  queues: Record<string, PressQueue> = {}
  input: { rowId: string; state: TextareaState } | null = null
  queue = new PressQueue(queueIo)
  tracks: Tracks = NO_TRACKS
  tabCounts = new TabCounts()
  heights = new Heights()
  viewCache = new ViewCache(() => {
    const read = this.readSession
    return read && { read, ui: this.ui, shown: this.queue.shown, machine: this.place.machine }
  })
  tracksOf = ''
  /** The blocks of the last draw, whose buttons give a key's press its label and effects. */
  blocks: Block[] = []
  lastDraw: LastDraw = NO_DRAW
  timeLeft: ReadonlyMap<string, TimeLeft> = new Map()
  linesAbove: LinesAbove = NO_LINES_ABOVE
  focus: FocusHandle | null = null
  /** When the person last pressed a key or clicked in the look, which lets the rows it moves grow at once. */
  movedAt = 0
  fetched = new FetchedReads()
  /** The presses drawn applied when the controller last read the session. */
  shownRead: readonly ShownPress[] = []
  /** The next read for the presses still out, the next draw for a move, and the controller's next wake. */
  outTimer: Timer | null = null
  drawTimer: Timer | null = null
  message = new MessageLook()
  fades = new HeldFades()
  boxes = new BoxAims()
  insets = new InsetWraps()
  spentLeaves = new SpentLeaves()
  wake: { at: number; isRead: boolean; timer: Timer } | null = null
  look = new LookReports()
  codexDaemon = new CodexDaemonAnswers(herdrRun)
  collapses = new CollapseSaves()
  scroll: ListScroll | null = null
  scopes = new ScopeController(placeOn, {
    isSessionTyping: () => this.ui.typing !== null,
    onPin: () => this.syncInput(false),
    onField: isMove => this.syncInput(isMove),
    onMoved: () => {
      this.movedAt = Date.now()
    },
  })

  init(_props: unknown, cx: Context): void {
    this.focus = cx.focus_handle()
    this.scroll = new ListScroll()
    this.scopes.init(props(), isChecking(), () => this.isOnScreen(), cx)
    startBackground(this, { isChecking, appHome, watchFolder }, cx)
    startPanelRequests(herdr, isChecking, cx)
  }

  get readSession(): Read | null {
    return this.read?.is === 'read' ? this.read : null
  }

  /** The session's view at `now`, with the rows and notes the controller holds, or null before a read. */
  viewAt(now: number): SessionView | null {
    return this.viewCache.at(now)
  }

  /**
   * Runs `events` through the shared controller, then its commands, then the answers of presses that ended, and draws.
   * List use and typing change nothing drawn, so they draw only when their commands do.
   */
  apply(events: UiEvent[], cx: Context, from: Button | null = null): void {
    const now = Date.now()
    const view = this.viewAt(now)
    if (view === null) {
      const help = events.find(e => e.type === 'show-help')
      if (help) {
        this.ui = { ...this.ui, isHelpShown: help.isShown }
        cx.notify()
      }
      return
    }
    const isMove = events.some(isLookMove)
    if (events.some(e => e.type === 'read')) this.shownRead = this.queue.shown
    if (isMove && this.movedAt <= this.tracks.drawnAt) this.fetched.note(this, this.readSession, this.ui, now)
    const applied = applyEvents(this.ui, view, events, now)
    this.ui = applied.ui
    if (isMove) this.movedAt = now
    if (events.some(e => e.type === 'show-help' && e.isShown)) this.scroll?.startOver('help')
    this.syncInput(isMove)
    for (const c of applied.commands) this.run(c, from, cx)
    scheduleWake(this, applied.nextWakeAt, view, cx)
    this.viewCache.prepare(cx)
    const isDrawn = !events.every(e => e.type === 'list-input' || e.type === 'edit-draft')
    if (!this.endPresses(cx) && !this.readShown(cx) && isDrawn) cx.notify()
  }

  /** Gives the controller a read when the presses the look draws applied changed, as their host's publish would. */
  readShown(cx: Context): boolean {
    const read = this.readSession
    if (read === null || this.shownRead === this.queue.shown) return false
    this.apply([{ type: 'read', host: hostFactsOf(read) }], cx)
    return true
  }

  /** Gives the controller how the presses that ended since the last call went. Returns whether any had. */
  endPresses(cx: Context): boolean {
    const ended = this.queue.takeEnded()
    if (ended.length > 0)
      this.apply(
        ended.map(e => ({ type: 'press-settled', pressId: e.uiPressId, outcome: e.outcome })),
        cx,
      )

    return ended.length > 0
  }

  run(c: UiCommand, from: Button | null, cx: Context): void {
    const sessionId = this.sessionId
    const read = this.readSession
    const place = this.place
    if (c.kind === 'press') sendPress(this, { appHome: place.appHome, machine: place.machine, hereIo }, c, from, cx)
    else if (c.kind === 'save-collapse' && sessionId && read) {
      const to = { appHome: place.appHome(), sessionId }
      const collapse = { isCollapsed: c.isCollapsed, at: Date.now() }
      this.collapses.save({ io: place.io, to, read, row: c.id, collapse }, cx)
    } else if (c.kind === 'read' && sessionId) this.load(sessionId, cx)
    else if (c.kind === 'tab-shown' && c.startsOver) this.scroll?.startOver(c.tab)
  }

  /**
   * Holds the open field to the controller's: lets go of one it closed, giving the keys to the look, and opens the one
   * it opened, with its draft. The new field takes the keys on the person's own move, or when the look holds them.
   */
  syncInput(isMove: boolean): void {
    const isZoomed = this.scopes.isPinned() || this.scopes.typing !== null
    const typing = isZoomed ? this.scopes.typing : this.ui.typing
    if (this.input !== null && this.input.rowId === typing) return
    const hadField = this.input !== null
    this.releaseField()
    if (typing === null) return void (hadField && this.focus?.focus())
    const state = TextareaState.new({
      placeholder: (isZoomed ? this.scopes.typingHint : this.hints[typing]) ?? '',
      value: isZoomed ? (this.scopes.drafts.get(typing) ?? '') : (this.ui.drafts[typing]?.text ?? ''),
    })
    state.set_auto_grow(1, REPLY_FIELD_LINES)
    let text = state.value()
    let before = text
    state.on('change', (_e, cx) => {
      before = text
      text = state.value()
      if (isZoomed) this.scopes.editDraft(typing, text, cx)
      else this.apply([{ type: 'edit-draft', id: typing, text }], cx)
    })
    state.on('submit', (e, cx) => {
      if (e.shift) return
      if (isEnterEdit(before, text)) {
        text = before
        state.set_value(before)
        if (isZoomed) this.scopes.editDraft(typing, text, cx)
        else this.apply([{ type: 'edit-draft', id: typing, text }], cx)
      }
      if (isZoomed) this.scopes.sendDraft(typing, cx)
      else this.apply(buttonEvents({ is: 'send', rowId: typing }, this.ui, 'key'), cx)
    })
    this.input = { rowId: typing, state }
    if (isMove || this.focus?.is_focused()) state.focus()
  }

  /** Lets go of the open field without moving the keys, so it can run while the look draws. */
  releaseField(): void {
    this.input?.state.release()
    this.input = null
  }

  /** The placeholder of each field the last draw offered, by row. */
  hints: Record<string, string> = {}

  /** Reads the session, one read at a time. With `isCheck`, a session on another machine is read only if it changed. */
  load(sessionId: string, cx: Context, isCheck = false): void {
    loadSession(this, sessionId, cx, isCheck)
  }

  async took({ read, unreachable }: Held, cx: Context): Promise<void> {
    const isNew = read !== this.read
    const wasUnreachable = this.unreachable !== null
    this.read = read
    this.unreachable = unreachable
    if (this.movedAt > this.tracks.drawnAt) this.fetched.note(this, this.readSession, this.ui, Date.now())
    const isAnswered = read?.is === 'read' && unreachable === null
    if (isNew && read?.is === 'read') {
      if (!this.isOpened) this.ui = opened(this.ui, this.shownAt)
      this.isOpened = true
      this.apply([{ type: 'read', host: hostFactsOf(read) }], cx)
    } else cx.notify()
    if (isAnswered && wasUnreachable) this.queue.restartWaits()
    if (isAnswered) await settlePresses(this, read, cx)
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
    const page = { tab: this.ui.tab, sessionId: this.sessionId, read: this.read }
    const scrolledY = this.scroll?.scrolledY('overview') ?? 0
    await this.look.check(this.place.io, this.place.appHome(), isShown, page, Date.now(), scrolledY)
  }

  close(): Promise<void> {
    return this.checkLook(true)
  }

  /** Follows the terminal Herdr says to, and starts reading its session when that changes. */
  track(cx: Context): void {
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
    this.scopes.syncTerminals(terminalRecords, isChecking(), cx)
    const ownPane = placement.pane ?? splitPaneOf(placement.beside, paneList, terminalRecords)
    const besidePane = placement.beside === undefined ? undefined : ownPane
    const { shared, setShared } = herdr as Partial<Pick<typeof herdr, 'shared' | 'setShared'>>
    const beside = besidePanesOf(shared?.(BESIDE_PANES_KEY), paneList, besidePane)
    if (beside.isChanged && setShared) cx.spawn(async () => setShared(BESIDE_PANES_KEY, beside.listed))
    this.tab = tabOf(placement, paneList, terminalRecords, beside.listed, focused()?.tab, this.tab)
    if (this.tab === null) return
    const where = { focused: focused(), panes: paneList, terminals: terminalRecords }
    this.followed = follow(where, this.tab, this.last, cli => this.codexDaemon.isOn(cli, Date.now(), cx))
    if (this.followed.is !== 'no-terminal') this.last = this.followed.terminal
    this.pane = ownPaneId(ownPane, paneList, this.tab, terminalRecords, this.last)
    if (this.scopes.isPinned()) {
      this.isReadPaused = true
      return
    }
    const sessionId = this.followed.is === 'session' ? this.followed.sessionId : null
    if (sessionId === this.sessionId) {
      if (this.isReadPaused && sessionId) this.load(sessionId, cx)
      this.isReadPaused = false
      return
    }
    this.isReadPaused = false
    const now = Date.now()
    if (this.sessionId) {
      this.left[this.sessionId] = { ui: closed(this.ui), shownAt: now }
      this.queues[this.sessionId] = this.queue
    }
    const kept = (sessionId && this.left[sessionId]) || null
    const queue = (sessionId && this.queues[sessionId]) || null
    if (sessionId) delete this.left[sessionId]
    if (sessionId) delete this.queues[sessionId]
    this.queues = Object.fromEntries(Object.entries(this.queues).filter(([, q]) => q.holdsPresses()))
    this.left = keptLeft(this.left, id => this.queues[id] !== undefined)
    this.sessionId = sessionId
    const f = this.followed
    this.place = f.is === 'session' ? placeOn(f.machine, f.appHome) : placeOn(null)
    this.read = null
    this.unreachable = null
    this.ui = kept?.ui ?? freshUi(HERDR_LOOK, this.ui.tab)
    this.shownAt = now
    this.isOpened = false
    this.queue = queue ?? new PressQueue(this.place.io)
    this.outTimer?.cancel()
    this.outTimer = null
    this.wake?.timer.cancel()
    this.wake = null
    this.releaseField()
    this.heights.clear([TAB_WORDS])
    this.scroll?.startAllOver()
    if (sessionId) this.load(sessionId, cx)
  }

  private scopeInfo() {
    const terminal = this.followed.is === 'no-terminal' ? null : this.followed.terminal
    return this.scopes.viewFor(terminal, Date.now())
  }

  showSessionTab(tab: ShownTab | null, cx: Context): void {
    const info = this.scopeInfo()
    if (tab !== null && info.isZoomed && info.focusedKey && info.footer.groupRootKey === info.focusedKey) {
      this.scopes.enterSingleSession(info.focusedKey, cx)
    } else if (this.scopes.isPinned()) {
      this.scopes.setScope({ kind: 'follow' }, cx)
    }
    const next = tab ?? this.ui.tab
    this.track(cx)
    this.syncInput(false)
    if (this.viewAt(Date.now()) !== null) {
      this.apply([{ type: 'show-tab', tab: next }], cx)
    } else {
      this.ui = { ...this.ui, tab: next, isHelpShown: false }
      cx.notify()
    }
  }

  showGroupTab(rootKey: SessionKey, cx: Context): void {
    const info = this.scopeInfo()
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

  onKey(key: string, tabs: TabCell[], blocks: Block[], cx: Context): void {
    const info = this.scopeInfo()
    handleMainKey(key, tabs, blocks, this, cx, info.isZoomed, info.footer)
  }

  /** Gives focus to `terminal`, or the terminal the look follows. */
  focusTerminal(terminal?: string): void {
    const target = terminal ?? (this.followed.is !== 'no-terminal' ? this.followed.terminal : null)
    if (target) run('pane.focus', { terminal: target })
  }

  /** What a press's opens and copies in the look that shows several sessions run with, on the clipboard of `cx`. */
  hereIo(projectFolder: string | null, machine: string | null, cx: Context): HereIo {
    return hereIo(projectFolder, machine, cx)
  }

  render(cx: Context): Element {
    this.track(cx)
    const t = theme() as Theme
    const mono = (theme() as { typography?: { mono?: string } }).typography?.mono ?? 'Menlo'
    return renderInboxView(this, { t, mono, zoom: zoomOf(settings()) }, cx)
  }
}

/**
 * Whether `after` is `before` with one stretch, which may be empty, replaced by a line break. Herdr's text area types
 * that break for Enter, over the selection if there is one, before it fires `submit`.
 */
function isEnterEdit(before: string, after: string): boolean {
  let start = 0
  while (start < before.length && before[start] === after[start]) start++
  const room = Math.min(before.length, after.length) - start
  let end = 0
  while (end < room && before[before.length - 1 - end] === after[after.length - 1 - end]) end++

  return after.slice(start, after.length - end) === '\n'
}
