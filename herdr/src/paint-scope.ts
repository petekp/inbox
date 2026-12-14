import { div } from 'gpui-kit'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { TextareaState } from 'gpui-base'
import type { ShownTab } from '../../core/view/tabs'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { Block, Button } from './blocks'
import type { HereIo } from './run-here'
import type { BoxAims } from './box-aims'
import type { InsetWraps } from './inset-wraps'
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
import { inboxScreenEl, rootScreenEl } from './paint-screen'
import { chevronEl } from './paint-chevron'
import type { ListScroll } from './paint-list'
import type { MessageLook } from './paint-message'
import { fitEl } from './paint-space'
import {
  BOX_RADIUS,
  BUTTON_H,
  CONTROL_GAP,
  EDGE,
  INSET,
  SMALL_GAP,
  TAB_RADIUS,
  colorOf,
  faintOf,
  onSize,
  paneFit,
  pressedFillOf,
  pressedOverOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PressQueue } from './press-queue'
import type { Followed } from './follow'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { Unreachable } from './reads'
import type { PaneScope, ScopeBarModel, ScopeMenuItem } from './scope'
import type { ScopeController } from './scope-controller'
import { SpentLeaves } from './spent-leaves'
import { LIST_INPUT_STEP_MS, statusDrawn } from './status-look'
import type { LookReports } from './look-reports'
import { TabCounts } from './tab-counts'
import { timeLeftDraws } from './time-left'
import type { TimeLeft } from './time-left'
import type { Tracks } from './tracks'
import type { ViewCache } from './view-cache'
import { nextDrawAt } from './wake'

/**
 * Paints a single-line Scope trigger (`All`, `<Fleet> · Fleet`, `<Session> · Current`, plus chevron)
 * and, when scoped with asks outside the current view, a right-aligned `+N elsewhere` jump pill.
 */
function scopeBarEl(
  bar: ScopeBarModel,
  menuOpen: boolean,
  onToggleMenu: (cx: Context) => void,
  onJumpAll: (cx: Context) => void,
  p: Paint,
): Element {
  if (!bar.showBar) return div().id('scope-bar-empty')
  const { t } = p

  return h_flex()
    .id('scope-bar')
    .flex_none()
    .px(EDGE)
    .pt(EDGE)
    .gap(SMALL_GAP)
    .items_center()
    .child(
      h_flex()
        .id('scope-trigger')
        .h(BUTTON_H)
        .px(INSET)
        .gap(SMALL_GAP)
        .items_center()
        .min_w(0)
        .rounded(TAB_RADIUS)
        .border_1()
        .border_color(menuOpen ? t.muted : t.border)
        .bg(menuOpen ? t.selected : t.raised)
        .text_color(t.foreground)
        .accessibility_label(
          bar.triggerAsks > 0
            ? `${bar.triggerLabel}, ${bar.triggerAsks} asks`
            : bar.triggerDetail
              ? `${bar.triggerLabel}, ${bar.triggerDetail}`
              : bar.triggerLabel,
        )
        .hover(s => s.bg(t.hover))
        .active(s => s.bg(pressedOverOf(t, menuOpen ? t.selected : t.raised)))
        .on_click((_e, cx) => onToggleMenu(cx))
        .child(div().min_w(0).truncate().font_semibold().child(bar.triggerLabel))
        .when(bar.triggerDetail !== null, e =>
          e.child(
            div()
              .flex_none()
              .font_normal()
              .text_color(faintOf(t))
              .child(`· ${bar.triggerDetail ?? ''}`),
          ),
        )
        .when(bar.triggerAsks > 0, e =>
          e.child(div().flex_none().font_semibold().text_color(colorOf(t, 'needsYou')).child(String(bar.triggerAsks))),
        )
        .child(chevronEl(menuOpen, t, false, t.muted)),
    )
    .child(div().flex_1())
    .when(bar.elsewhereAsks > 0, e =>
      e.child(
        h_flex()
          .id('scope-elsewhere')
          .flex_none()
          .h(BUTTON_H)
          .px(INSET)
          .items_center()
          .rounded(TAB_RADIUS)
          .text_color(colorOf(t, 'needsYou'))
          .hover(s => s.bg(t.hover))
          .active(s => s.bg(pressedFillOf(t)))
          .on_click((_e, cx) => onJumpAll(cx))
          .child(`+${bar.elsewhereAsks} elsewhere`),
      ),
    )
}

function scopeMenuOverlayEl(
  bar: ScopeBarModel,
  selectedIndex: number,
  onSelect: (scope: PaneScope, cx: Context) => void,
  onClose: (cx: Context) => void,
  p: Paint,
): Element {
  const { t } = p
  const rows: Element[] = []
  let prevSection: ScopeMenuItem['section'] | null = null

  bar.menuItems.forEach((item, index) => {
    if (item.section !== prevSection && item.section !== 'views') {
      const heading = item.section === 'needsYou' ? 'Needs you' : 'Fleets'
      rows.push(div().px(INSET).pt(CONTROL_GAP).text_color(faintOf(t)).child(heading))
    }
    prevSection = item.section
    const isHighlighted = index === selectedIndex
    rows.push(
      h_flex()
        .id(`scope-option-${item.id}`)
        .h(BUTTON_H)
        .px(INSET)
        .gap(SMALL_GAP)
        .items_center()
        .when(isHighlighted, e => e.bg(t.selected))
        .when(!isHighlighted, e => e.hover(s => s.bg(t.hover)))
        .active(s => s.bg(isHighlighted ? pressedOverOf(t, t.selected) : pressedFillOf(t)))
        .on_click((_e, cx) => onSelect(item.scope, cx))
        .child(
          div()
            .w(14)
            .flex_none()
            .text_color(t.muted)
            .child(item.isActive ? '✓' : ''),
        )
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(SMALL_GAP)
            .items_center()
            .child(
              div()
                .when(Boolean(item.detail), e => e.flex_none())
                .when(!item.detail, e => e.min_w(0).truncate())
                .when(item.isActive, e => e.font_semibold())
                .text_color(t.foreground)
                .child(item.label),
            )
            .when(Boolean(item.detail), e =>
              e.child(
                div()
                  .min_w(0)
                  .truncate()
                  .text_color(faintOf(t))
                  .child(item.detail ?? ''),
              ),
            ),
        )
        .when(item.asksCount > 0, e =>
          e.child(div().flex_none().font_semibold().text_color(colorOf(t, 'needsYou')).child(String(item.asksCount))),
        )
        .when(item.asksCount === 0 && item.sessionsCount > 1, e =>
          e.child(div().flex_none().text_color(faintOf(t)).child(String(item.sessionsCount))),
        ),
    )
  })

  return div()
    .id('scope-menu-layer')
    .absolute()
    .inset_0()
    .child(
      div()
        .id('scope-menu-scrim')
        .absolute()
        .inset_0()
        .on_click((_e, cx) => onClose(cx)),
    )
    .child(
      v_flex()
        .id('scope-menu')
        .absolute()
        .top(EDGE + BUTTON_H + CONTROL_GAP)
        .left(EDGE)
        .right(EDGE)
        .max_h(320)
        .overflow_y_scroll()
        .rounded(BOX_RADIUS)
        .border_1()
        .border_color(t.border)
        .bg(t.raised)
        .py(CONTROL_GAP)
        .children(rows),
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
  input: { rowId: string; state: TextareaState } | null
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
  insets: InsetWraps
  spentLeaves: SpentLeaves
  look: LookReports
  scroll: ListScroll | null
  scopes: ScopeController
  apply(events: UiEvent[], cx: Context, from?: Button | null): void
  focusTerminal(terminal?: string): void
  hereIo(projectFolder: string | null, machine: string | null, cx: Context): HereIo
  onKey(key: string, tabs: TabCell[], blocks: Block[], cx: Context, menuItems?: readonly ScopeMenuItem[]): void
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
  const sessionViews = pinned ? null : host.viewCache.drawn(now, cx)
  const raw = sessionViews?.view ?? null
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
            hereIo: (projectFolder, machine) => host.hereIo(projectFolder, machine, pressCx),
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
    insets: host.insets,
  }
  const root = rootScreenEl(
    t,
    onSize(host, 'paneWidth', s => s.width),
  )
  if (!pinned && screen?.is === 'message') {
    host.timeLeft = new Map()
    host.tracksOf = ''
    host.blocks = []
    host.lastDraw = { ...NO_DRAW, tab: ui.tab }
    host.look.status.drew(null, now)
    const message = host.message.draw(screen.message, paint, (key: string) => resized.has(key))
    host.boxes.drew()
    host.insets.drew(now)
    const wakeAt = [host.fades.drew(), message.nextAt].filter(at => at !== null)
    if (wakeAt.length > 0) host.drawTimer = cx.timer.after(Math.max(0, Math.min(...wakeAt) - now), c => c.notify())
    const msgBar = scopeInfo?.bar
    const msgOverlay =
      msgBar?.showBar && host.scopes.scopeMenuOpen
        ? scopeMenuOverlayEl(
            msgBar,
            host.scopes.scopeMenuIndex,
            (next, sCx) => host.scopes.setScope(next, sCx),
            cCx => host.scopes.closeScopeMenu(cCx),
            paint,
          )
        : null
    return root
      .when(Boolean(msgBar?.showBar), e =>
        e
          .relative()
          .on_key_down((event, keyCx) => host.onKey(event.keystroke, [], [], keyCx, msgBar!.menuItems))
          .child(
            fitEl(
              'scope',
              paint,
              scopeBarEl(
                msgBar!,
                host.scopes.scopeMenuOpen,
                mCx => host.scopes.toggleScopeMenu(mCx, msgBar!.menuItems),
                jCx => host.scopes.jumpAllAsks(jCx),
                paint,
              ),
            ),
          ),
      )
      .child(message.el)
      .when(Boolean(msgOverlay), e => e.child(msgOverlay!))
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
  const isAnswer = !pinned && isAnswerDraw(host.lastDraw, thisDraw, sessionViews?.published ?? null)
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
  const scopeBar = scoped ? scoped.bar : scopeInfo!.bar
  const header = scopeBar.showBar
    ? fitEl(
        'scope',
        paint,
        scopeBarEl(
          scopeBar,
          host.scopes.scopeMenuOpen,
          mCx => host.scopes.toggleScopeMenu(mCx, scopeBar.menuItems),
          jCx => host.scopes.jumpAllAsks(jCx),
          paint,
        ),
      )
    : null
  const overlay =
    scopeBar.showBar && host.scopes.scopeMenuOpen
      ? scopeMenuOverlayEl(
          scopeBar,
          host.scopes.scopeMenuIndex,
          (next, sCx) => host.scopes.setScope(next, sCx),
          cCx => host.scopes.closeScopeMenu(cCx),
          paint,
        )
      : null

  const listInput = (listCx: Context) => {
    if (pinned) return
    const isNew = Date.now() - (host.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew) host.apply([{ type: 'list-input' }], listCx)
  }

  const drawn = inboxScreenEl({
    root,
    focus: host.focus,
    header,
    overlay,
    tabs,
    banners: scoped ? scoped.banners : screen?.is === 'inbox' ? screen.banners : [],
    trimmedNote: !pinned && screen?.is === 'inbox' ? screen.trimmedNote : null,
    blocks: moved.blocks,
    isHelpShown: helpShown,
    tab: activeTab,
    paint,
    scroll: host.scroll,
    cx,
    onKey: (keystroke, keyCx) => host.onKey(keystroke, sourceTabs, shown, keyCx, scopeBar.menuItems),
    onListHeight: onSize(host, 'listHeight', s => s.height),
    onListUse: listInput,
    onListClick: () => {
      const field = isFieldDrawn(pinned ? host.scopes.typing : host.ui.typing, helpShown) ? host.input : null
      if (field) field.state.focus()
      else host.focus?.focus()
    },
  })
  host.boxes.drew()
  host.insets.drew(now)
  const wakeAt = nextDrawAt(now, moved, [
    host.fades.drew(),
    held.nextAt,
    host.tabCounts.nextAt,
    host.insets.nextAt,
    scoped?.wakeAt ?? null,
  ])
  if (wakeAt !== null) host.drawTimer = cx.timer.after(Math.max(0, wakeAt - now), c => c.notify())

  return drawn
}
