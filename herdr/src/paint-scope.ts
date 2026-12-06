import { div } from 'gpui-kit'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { InputState } from 'gpui-base'
import type { BannerView } from '../../core/view/banners'
import type { ShownTab } from '../../core/view/tabs'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import type { BoxAims } from './box-aims'
import { NO_DRAW, buttonEvents, drawOf, fieldHints, isAnswerDraw, titleClickEvents } from './controller'
import type { LastDraw } from './controller'
import { helpBlocks } from './draw-help'
import type { TabCell } from './draw'
import { FetchedReads, screenAt } from './fetched'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import type { LinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import { HeldFades } from './held-fades'
import { Heights } from './heights'
import { isFieldDrawn } from './keys'
import { moveRows } from './motion'
import { blockEl } from './paint-blocks'
import { bannerEl, sessionNoteEl, tabsEl } from './paint-chrome'
import { ListScroll, listEl } from './paint-list'
import { MessageLook } from './paint-message'
import { fitEl, spacedEls } from './paint-space'
import { BUTTON_H, CONTROL_GAP, EDGE, INSET, LINE, SMALL_GAP, TAB_RADIUS, TEXT, onSize, paneFit } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PressQueue } from './press-queue'
import type { Followed } from './follow'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { SessionView } from '../../core/view/session-view'
import type { Unreachable } from './reads'
import type { PaneScope, ScopeBarModel } from './scope'
import type { ScopeController } from './scope-controller'
import { SpentLeaves } from './spent-leaves'
import { LIST_INPUT_STEP_MS, statusDrawn } from './status-look'
import type { LookReports } from './look-reports'
import { TabCounts } from './tab-counts'
import { timeLeftDraws } from './time-left'
import type { TimeLeft } from './time-left'
import type { Tracks } from './tracks'
import type { DrawnTab } from './tab-counts'
import type { ViewCache } from './view-cache'
import { nextDrawAt } from './wake'

/**
 * Paints the compact Scope bar above the Inbox tab bar (`All`, `Fleet: <root>`, `Follow: <label>`, and
 * right-aligned `+N elsewhere` jump pill). Every pill has a stable `.id(...)` for click & motion stability.
 */
function scopeBarEl(
  bar: ScopeBarModel,
  onSelect: (scope: PaneScope, cx: Context) => void,
  onJumpAll: (cx: Context) => void,
  p: Paint,
): Element {
  if (!bar.showBar) return div().id('scope-bar-empty')
  const { t } = p

  return h_flex()
    .id('scope-bar')
    .flex_none()
    .flex_wrap()
    .px(EDGE)
    .pt(EDGE)
    .gap_x(SMALL_GAP)
    .gap_y(CONTROL_GAP)
    .items_center()
    .children(
      bar.chips.map(chip =>
        h_flex()
          .id(`scope-chip-${chip.id}`)
          .h(BUTTON_H)
          .px(INSET)
          .gap(SMALL_GAP)
          .items_center()
          .rounded(TAB_RADIUS)
          .accessibility_label(chip.badge ? `${chip.label}, ${chip.badge}` : chip.label)
          .when(chip.isActive, e => e.bg(t.raised).text_color(t.foreground).font_semibold())
          .when(!chip.isActive, e => e.text_color(t.muted).hover(s => s.text_color(t.foreground)))
          .on_click((_e, cx) => onSelect(chip.scope, cx))
          .child(chip.label)
          .when(chip.badge !== null, e =>
            e.child(
              div()
                .font_normal()
                .text_color(t.muted)
                .child(chip.badge ?? ''),
            ),
          ),
      ),
    )
    .when(bar.elsewhereAsks > 0, e =>
      e.child(div().flex_1()).child(
        h_flex()
          .id('scope-elsewhere')
          .h(BUTTON_H)
          .px(INSET)
          .items_center()
          .rounded(TAB_RADIUS)
          .text_color(t.muted)
          .hover(s => s.text_color(t.foreground))
          .on_click((_e, cx) => onJumpAll(cx))
          .child(`+${bar.elsewhereAsks} elsewhere`),
      ),
    )
}

/** Paints the main Inbox pane body (optional Scope bar, tabs, banners, optional trimmed note, and block list). */
function paintInboxPane(o: {
  root: Element
  paint: Paint
  scopeBar: ScopeBarModel
  onSelectScope: (scope: PaneScope, cx: Context) => void
  onJumpAll: (cx: Context) => void
  tabs: DrawnTab[]
  isHelpShown: boolean
  banners: BannerView[]
  trimmedNote: string | null
  scroll: ListScroll | null
  place: ShownTab | 'help'
  blocks: Block[]
  cx: Context
  onHeight: (size: { width: number; height: number }, cx: Context) => void
  onUse: (cx: Context) => void
  onClickList: () => void
}): Element {
  const { root, paint, scopeBar, tabs, isHelpShown, banners, trimmedNote } = o
  return root
    .when(scopeBar.showBar, e =>
      e.child(fitEl('scope', paint, scopeBarEl(scopeBar, o.onSelectScope, o.onJumpAll, paint))),
    )
    .child(fitEl('tabs', paint, tabsEl(tabs, isHelpShown, paint)))
    .child(
      fitEl(
        'chrome',
        paint,
        v_flex()
          .children(banners.map(b => bannerEl(b, paint.t).mt(EDGE)))
          .when(trimmedNote !== null, e => e.child(sessionNoteEl(trimmedNote ?? '', paint.t))),
      ),
    )
    .child(
      listEl({
        p: paint,
        scroll: o.scroll,
        place: o.place,
        cx: o.cx,
        rows: spacedEls(o.blocks, paint, b => blockEl(b, paint)),
        onHeight: o.onHeight,
        onUse: o.onUse,
        onClick: o.onClickList,
      }),
    )
}

type Timer = { cancel(): void }
type Read = Extract<ReadSession, { is: 'read' }>

/** Hosts the GPUI element tree and motion pass for `Inbox.render()`. */
type InboxRenderHost = {
  ui: UiState
  sessionId: string | null
  followed: Followed
  read: ReadSession | null
  readSession: Read | null
  place: { machine: string | null }
  unreachable: Unreachable | null
  paneWidth: number
  listHeight: number | null
  shownAt: number
  queue: PressQueue
  input: { rowId: string; state: InputState } | null
  tracks: Tracks
  tracksOf: string
  tabCounts: TabCounts
  heights: Heights
  viewCache: ViewCache
  blocks: Block[]
  hints: Record<string, string>
  lastDraw: LastDraw
  timeLeft: ReadonlyMap<string, TimeLeft>
  linesAbove: LinesAbove
  focus: FocusHandle | null
  movedAt: number
  fetched: FetchedReads
  drawTimer: Timer | null
  message: MessageLook
  fades: HeldFades
  boxes: BoxAims
  spentLeaves: SpentLeaves
  look: LookReports
  scroll: ListScroll | null
  scopes: ScopeController
  viewAt(now: number): SessionView | null
  apply(events: UiEvent[], cx: Context, from?: Button | null): void
  focusTerminal(terminal?: string): void
  openUrl(url: string): void
  onKey(key: string, tabs: TabCell[], blocks: Block[], cx: Context): void
}

export function renderInboxView(
  host: InboxRenderHost,
  env: { t: Theme; mono: string; zoom: number },
  cx: Context,
): Element {
  const { t, mono, zoom } = env
  const now = Date.now()
  const ui = host.ui
  const pinned = host.scopes.isPinned()
  const raw = pinned ? null : host.viewAt(now)
  const screen = pinned ? null : screenAt(host, host.read, ui, raw, now)
  host.drawTimer?.cancel()
  host.drawTimer = null
  const followedTerminal = host.followed.is !== 'no-terminal' ? host.followed.terminal : null
  const scoped = pinned ? host.scopes.draw(followedTerminal, now) : null
  const scopeInfo = pinned && scoped ? null : host.scopes.viewFor(followedTerminal, now)
  const activeTab = pinned ? host.scopes.tab : ui.tab
  const tracksOf = pinned
    ? `scoped:${host.scopes.scope.kind}:${host.scopes.scope.kind === 'fleet' ? host.scopes.scope.rootKey : ''} ${activeTab} ${host.scopes.isHelpShown}`
    : `${host.sessionId} ${ui.tab} ${ui.isHelpShown}`
  const isFirst = tracksOf !== host.tracksOf
  const resized = host.heights.takeResized()
  let isForming = false
  const paint: Paint = {
    t,
    mono,
    press: (b, pressCx, isAll) =>
      pinned
        ? host.scopes.handleButton(b, pressCx, {
            focusTerminal: terminal => host.focusTerminal(terminal),
            openUrl: url => host.openUrl(url),
          })
        : b.does.is === 'focusTerminal'
          ? host.focusTerminal()
          : host.apply(buttonEvents(b.does, host.ui, 'click', isAll), pressCx, b),
    collapse: (id, isCollapsed, collapseCx, isAll) =>
      pinned
        ? host.scopes.toggleCollapse(id, collapseCx)
        : host.apply(titleClickEvents(host.ui, id, isCollapsed, isAll === true), collapseCx),
    select: (id, selectCx) =>
      pinned ? host.scopes.selectRow(id, selectCx) : host.apply(titleClickEvents(host.ui, id, false, false), selectCx),
    pick: (tab: ShownTab, pickCx) =>
      pinned ? host.scopes.pickTab(tab, pickCx) : host.apply([{ type: 'show-tab', tab }], pickCx),
    motion: new Map(),
    heights: host.heights,
    isAtOnce: key => isForming || resized.has(key),
    measure: (key, size, measureCx, isWidthDrawn) =>
      host.heights.measure(key, size, zoom, isWidthDrawn) && measureCx.notify(),
    now,
    newRows: newRowsOf(ui),
    closedSeen: new Map(Object.entries(ui.closedSeen)),
    tab: activeTab,
    timeLeft: new Map(),
    input: rowId => (host.input?.rowId === rowId ? host.input.state : null),
    ...paneFit(host, zoom),
    fades: host.fades,
    boxes: host.boxes,
  }
  const root = v_flex()
    .id('inbox')
    .size_full()
    .min_h(0)
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(TEXT)
    .line_height(LINE)
    .on_size_change(onSize(host, 'paneWidth', s => s.width))
  if (!pinned && screen?.is === 'message') {
    host.timeLeft = new Map()
    host.tracksOf = ''
    host.blocks = []
    host.lastDraw = { ...NO_DRAW, tab: ui.tab }
    host.look.status.drew(null, now)
    const message = host.message.draw(screen.message, paint, key => resized.has(key))
    host.boxes.drew()
    const wakeAt = [host.fades.drew(), message.nextAt].filter(at => at !== null)
    if (wakeAt.length > 0) host.drawTimer = cx.timer.after(Math.max(0, Math.min(...wakeAt) - now), c => c.notify())
    return root
      .when(Boolean(scopeInfo?.bar.showBar), e =>
        e.child(
          fitEl(
            'scope',
            paint,
            scopeBarEl(
              scopeInfo!.bar,
              (next, sCx) => host.scopes.setScope(next, sCx),
              jCx => host.scopes.jumpAllAsks(jCx),
              paint,
            ),
          ),
        ),
      )
      .child(message.el)
  }
  host.message.forget()
  const helpShown = pinned ? host.scopes.isHelpShown : ui.isHelpShown
  const inboxScreen = !pinned && screen?.is === 'inbox' ? screen : null
  const sourceBlocks = helpShown
    ? helpBlocks(inboxScreen ? inboxScreen.helpVersion : null)
    : scoped
      ? scoped.blocks
      : inboxScreen
        ? inboxScreen.blocks
        : []
  const shown = host.spentLeaves.drew(sourceBlocks, now, isFirst)
  host.blocks = shown
  host.hints = fieldHints(shown)
  const waits = !pinned && screen?.is === 'inbox' ? screen.waits : []
  const thisDraw = drawOf(activeTab, waits, pinned ? [] : host.queue.outs, pinned ? null : host.read)
  const isAnswer = !pinned && isAnswerDraw(host.lastDraw, thisDraw, host.viewCache.publishedAt(now))
  host.lastDraw = thisDraw
  const isOwnMove = host.movedAt > host.tracks.drawnAt
  const isInput = isAnswer || isOwnMove
  isForming = host.heights.isForming(isFirst, now, isInput)
  const lastAbove = isFirst ? NO_LINES_ABOVE : host.linesAbove
  const isAnsweredOnly = isAnswer && !isOwnMove
  const held = holdLinesAbove(shown, lastAbove, now, isForming, isOwnMove, host.fades)
  const fetched = host.fetched.drew(pinned ? null : host.readSession, isAnswer, now)
  const moved = moveRows(
    held.blocks,
    host.tracks,
    now,
    isFirst,
    isInput,
    host.heights,
    fetched,
    isForming,
    isAnsweredOnly,
  )
  host.linesAbove = heldAsDrawn(held, lastAbove, moved)
  host.tracks = moved.tracks
  host.tracksOf = tracksOf
  paint.motion = moved.motion
  const sourceTabs = scoped ? scoped.tabs : screen?.is === 'inbox' ? screen.tabs : []
  const tabs = host.tabCounts.draw(sourceTabs, moved.motion, now, isFirst)
  const read = !pinned && host.readSession && ui.tab === 'overview' && !ui.isHelpShown ? host.readSession : null
  const room = moved.nextAt === null ? paint.listRoom : null
  host.look.status.drew(
    !pinned && screen?.is === 'inbox'
      ? statusDrawn(host.sessionId, read, screen.view, moved.blocks, host.heights, room)
      : null,
    now,
  )
  host.timeLeft = timeLeftDraws(moved.blocks, host.timeLeft, now)
  paint.timeLeft = host.timeLeft
  const focus = host.focus
  const listInput = (listCx: Context) => {
    if (pinned) return
    const isNew = Date.now() - (host.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew) host.apply([{ type: 'list-input' }], listCx)
  }

  const drawn = paintInboxPane({
    root: root
      .when(focus !== null, e => (focus ? e.track_focus(focus) : e))
      .on_key_down((event, keyCx) => host.onKey(event.keystroke, sourceTabs, shown, keyCx)),
    paint,
    scopeBar: scoped ? scoped.bar : scopeInfo!.bar,
    onSelectScope: (next, sCx) => host.scopes.setScope(next, sCx),
    onJumpAll: jCx => host.scopes.jumpAllAsks(jCx),
    tabs,
    isHelpShown: helpShown,
    banners: scoped ? scoped.banners : screen?.is === 'inbox' ? screen.banners : [],
    trimmedNote: !pinned && screen?.is === 'inbox' ? screen.trimmedNote : null,
    scroll: host.scroll,
    place: helpShown ? 'help' : activeTab,
    blocks: moved.blocks,
    cx,
    onHeight: onSize(host, 'listHeight', s => s.height),
    onUse: listInput,
    onClickList: () => {
      const field = !pinned && isFieldDrawn(host.ui.typing, helpShown) ? host.input : null
      if (field) field.state.focus()
      else host.focus?.focus()
    },
  })
  host.boxes.drew()
  const wakeAt = nextDrawAt(now, moved, [host.fades.drew(), held.nextAt, host.tabCounts.nextAt])
  if (wakeAt !== null) host.drawTimer = cx.timer.after(Math.max(0, wakeAt - now), c => c.notify())

  return drawn
}
