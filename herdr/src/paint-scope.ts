import type { HereIo } from './run-here'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import type { TextareaState } from 'gpui-base'
import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import { NEXT_FRAME_MS } from './block-glide'
import type { Block } from './blocks'
import type { BoxAims } from './box-aims'
import type { InsetWraps } from './inset-wraps'
import type { ReflowHold } from './reflow-hold'
import { NO_DRAW, buttonEvents, drawOf, fieldHints, isAnswerDraw, titleClickEvents } from './controller'
import type { LastDraw } from './controller'
import { helpBlocks, scopeHelpOf } from './draw-help'
import { bannerBlocks } from './draw-scoped-tree'
import type { TabCell } from './draw'
import { FetchedReads, fittedScreen } from './fetched'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import type { LinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import { HeldFades } from './held-fades'
import { Heights } from './heights'
import { isFieldDrawn } from './keys'
import { moveRows } from './motion'
import { footerEl, zoomedHeaderEl, type FooterAncestorCell, type FooterExtra, type FooterTabCell } from './paint-chrome'
import { inboxScreenEl, rootScreenEl } from './paint-screen'
import type { ListScroll } from './paint-list'
import type { MessageLook } from './paint-message'
import { onSize, paneFit } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PaneWidth } from './pane-width'
import type { Followed } from './follow'
import type { FooterSummary } from './scope'
import type { ScopeController } from './scope-controller'
import type { SessionPage } from './session-page'
import { SpentLeaves } from './spent-leaves'
import { LIST_INPUT_STEP_MS, statusDrawn } from './status-look'
import type { LookReports } from './look-reports'
import { TabCounts } from './tab-counts'
import { timeLeftDraws } from './time-left'
import type { TimeLeft } from './time-left'
import type { Tracks } from './tracks'
import { nextDrawAt } from './wake'

type Timer = { cancel(): void }

/** Hosts the GPUI element tree and motion pass for `Inbox.render()`. */
type InboxRenderHost = {
  /** The session page the pane shows when it shows no Group or All page. */
  page: SessionPage
  followed: Followed
  paneWidth: number
  width: PaneWidth
  listHeight: number | null
  input: { rowId: string; state: TextareaState } | null
  tracks: Tracks
  tracksOf: string
  tabCounts: TabCounts
  heights: Heights
  blocks: Block[]
  hints: Record<string, string>
  lastDraw: LastDraw
  timeLeft: ReadonlyMap<string, TimeLeft>
  linesAbove: LinesAbove
  focus: FocusHandle | null
  movedAt: number
  shownView: ReturnType<ScopeController['settleScope']> | null
  fetched: FetchedReads
  drawTimer: Timer | null
  message: MessageLook
  fades: HeldFades
  boxes: BoxAims
  insets: InsetWraps
  reflow: ReflowHold
  spentLeaves: SpentLeaves
  look: LookReports
  scroll: ListScroll | null
  scopes: ScopeController
  syncInput(isMove: boolean): void
  showSessionTab(tab: ShownTab | null, cx: Context): void
  showGroupTab(rootKey: SessionKey, cx: Context): void
  showAllTab(cx: Context): void
  focusTerminal(terminal?: string): void
  hereIo(projectFolder: string | null, machine: string | null, cx: Context): HereIo
  onKey(drawn: DrawnKeys, key: string, cx: Context): void
}

/** What a key acts on: the page one draw showed, with its tabs, blocks and footer. */
export type DrawnKeys = {
  page: SessionPage
  tabs: TabCell[]
  blocks: Block[]
  isZoomed: boolean
  footer: FooterSummary
}

function buildFooterTabs(host: InboxRenderHost, footer: FooterSummary): FooterTabCell[] {
  const tabs: FooterTabCell[] = []
  if (footer.showSessionTab) {
    tabs.push({
      id: 'session',
      label: 'Session',
      badge: !footer.isSessionActive && footer.sessionAsks > 0 ? String(footer.sessionAsks) : null,
      isSelected: footer.isSessionActive,
      onPick: pCx => host.showSessionTab(null, pCx),
    })
  }
  if (footer.groupRootKey !== null) {
    const rootKey = footer.groupRootKey
    tabs.push({
      id: 'group',
      label: 'Group',
      badge: footer.groupAsks > 0 ? String(footer.groupAsks) : null,
      isSelected: footer.isGroupActive,
      onPick: pCx => host.showGroupTab(rootKey, pCx),
    })
  }
  if (footer.showAllTab) {
    tabs.push({
      id: 'all',
      label: 'All',
      badge: footer.allAsks > 0 ? String(footer.allAsks) : null,
      isSelected: footer.isAllActive,
      onPick: pCx => host.showAllTab(pCx),
    })
  }
  return tabs
}

function buildFooterExtra(host: InboxRenderHost, footer: FooterSummary): FooterExtra {
  return {
    elsewhere:
      footer.elsewhereAsks > 0 && !footer.showAllTab
        ? { asks: footer.elsewhereAsks, onPick: pCx => host.showAllTab(pCx) }
        : null,
    exitAll: footer.exitAllLabel ? { label: footer.exitAllLabel, onPick: pCx => host.showSessionTab(null, pCx) } : null,
  }
}
function buildFooterAncestors(host: InboxRenderHost, footer: FooterSummary): FooterAncestorCell[] {
  return footer.ancestors.map(a => ({
    sessionKey: a.sessionKey,
    name: a.name,
    onPick: () => {
      if (a.terminal) host.focusTerminal(a.terminal)
    },
  }))
}

export function renderInboxView(
  host: InboxRenderHost,
  env: { t: Theme; mono: string; zoom: number },
  cx: Context,
): Element {
  const { t, mono, zoom } = env
  const now = Date.now()
  const { page } = host
  const { ui } = page
  host.drawTimer?.cancel()
  host.drawTimer = null
  host.heights.startDraw()
  const followedTerminal = host.followed.is !== 'no-terminal' ? host.followed.terminal : null
  const editing = host.scopes.typing
  const viewInfo = host.scopes.drawnView(followedTerminal, now, host.shownView ?? undefined)
  const isZoomed = host.scopes.isPinned() || viewInfo.isZoomed
  const fitted = isZoomed ? null : fittedScreen(host, ui, page.viewCache.drawn(now, cx), now, zoom)
  const fit = fitted?.fit ?? paneFit(host, zoom, false)
  const screen = fitted?.screen ?? null
  const scoped = isZoomed ? host.scopes.drawZoomed(followedTerminal, now, viewInfo) : null
  if (editing !== null && host.scopes.typing === null) {
    // GPUI cannot move focus during render.
    cx.timer.after(0, next => {
      host.syncInput(false)
      next.notify()
    })
  }
  const footer = scoped ? scoped.footer : viewInfo.footer
  const coreScope = scoped ? scoped.coreScope : viewInfo.coreScope
  const activeSessionKey = scoped ? scoped.focusedKey : viewInfo.focusedKey
  const isGroup = coreScope.kind === 'fleet'
  const isAll = coreScope.kind === 'all'
  const footerTabs = buildFooterTabs(host, footer)
  const footerAncestors = buildFooterAncestors(host, footer)
  const footerExtra = buildFooterExtra(host, footer)
  const activeTab = isZoomed ? 'overview' : ui.tab
  const tracksOf = isAll
    ? `scoped:all ${host.scopes.isHelpShown}`
    : isGroup
      ? `scoped:fleet:${coreScope.rootKey} ${host.scopes.isHelpShown}`
      : `${page.key} ${ui.tab} ${ui.isHelpShown}`
  const helpShown = isZoomed ? host.scopes.isHelpShown : ui.isHelpShown
  const jumpTarget = isZoomed && !helpShown ? host.scopes.pendingScrollBlockId : null
  const isJumpStart = jumpTarget !== null && host.movedAt > host.tracks.drawnAt
  const isFirst = tracksOf !== host.tracksOf || isJumpStart
  const resized = host.heights.takeResized()
  let isForming = false
  const paint: Paint = {
    t,
    mono,
    press: (b, pressCx, isAllPress) =>
      isZoomed
        ? host.scopes.handleButton(b, pressCx, {
            focusTerminal: terminal => host.focusTerminal(terminal),
            hereIo: (projectFolder, machine) => host.hereIo(projectFolder, machine, pressCx),
            isAll: isAllPress === true,
          })
        : b.does.is === 'focusTerminal'
          ? host.focusTerminal()
          : b.does.is === 'copy'
            ? page.queue.copies.copy(b.does, pressCx)
            : page.apply(buttonEvents(b.does, page.ui, 'click', isAllPress), pressCx, b),
    collapse: (id, isCollapsed, collapseCx, isAllCollapse) =>
      isZoomed
        ? host.scopes.toggleCollapse(id, collapseCx)
        : page.apply(titleClickEvents(page.ui, id, isCollapsed, isAllCollapse === true), collapseCx),
    select: (id, selectCx) =>
      isZoomed
        ? host.scopes.selectRow(id, selectCx)
        : page.apply(titleClickEvents(page.ui, id, false, false), selectCx),
    pick: (tab: ShownTab, pickCx) =>
      isZoomed ? host.showSessionTab(tab, pickCx) : page.apply([{ type: 'show-tab', tab }], pickCx),
    motion: new Map(),
    heights: host.heights,
    isAtOnce: key => isForming || resized.has(key),
    sizeReport: (key, isWidthDrawn) => {
      host.heights.drawn(key)
      return (size, measureCx) => host.heights.measure(key, size, zoom, isWidthDrawn) && measureCx.notify()
    },
    now,
    newRows: newRowsOf(ui),
    closedSeen: new Map(Object.entries(ui.closedSeen)),
    tab: activeTab,
    timeLeft: new Map(),
    input: rowId => (host.input?.rowId === rowId ? host.input.state : null),
    ...fit,
    fades: host.fades,
    boxes: host.boxes,
    insets: host.insets,
    reflow: host.reflow,
    idScope: '',
  }
  host.width.windowWidth = window.viewport_size().width
  const takeWidth = onSize(host, 'paneWidth', s => s.width)
  const root = rootScreenEl(t, (size, sizeCx) => {
    host.width.measured(size.width, sizeCx)
    takeWidth(size, sizeCx)
  })
  if (!isZoomed && screen?.is === 'message' && !ui.isHelpShown) {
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
    return root
      .when(host.focus !== null, e => (host.focus ? e.track_focus(host.focus) : e))
      .on_key_down((event, keyCx) =>
        host.onKey({ page, tabs: [], blocks: [], isZoomed, footer }, event.keystroke, keyCx),
      )
      .child(message.el)
      .child(footerEl(footerTabs, false, paint, footerAncestors, footerExtra))
  }
  host.message.forget()
  const inboxScreen = !isZoomed && screen?.is === 'inbox' ? screen : null
  const sourceBlocks = helpShown
    ? helpBlocks(inboxScreen ? inboxScreen.helpVersion : null, scopeHelpOf(footer, activeSessionKey))
    : scoped
      ? [...bannerBlocks(scoped.banners), ...scoped.blocks]
      : inboxScreen
        ? inboxScreen.blocks
        : []
  const shown = host.spentLeaves.drew(sourceBlocks, now, isFirst)
  host.blocks = shown
  host.hints = fieldHints(shown)
  const waits = !isZoomed && screen?.is === 'inbox' ? screen.waits : []
  const thisDraw = drawOf(activeTab, waits, isZoomed ? [] : page.queue.outs, isZoomed ? null : page.read)
  const isAnswer = !isZoomed && isAnswerDraw(host.lastDraw, thisDraw, page.entry?.view ?? null)
  host.lastDraw = thisDraw
  const isOwnMove = host.movedAt > host.tracks.drawnAt
  const isInput = isAnswer || isOwnMove
  isForming = host.heights.isForming(isFirst, now, isInput)
  const lastAbove = isFirst ? NO_LINES_ABOVE : host.linesAbove
  const isAnsweredOnly = isAnswer && !isOwnMove
  const held = holdLinesAbove(shown, lastAbove, now, isForming, isOwnMove, host.fades)
  const fetched = host.fetched.drew(isZoomed ? null : page.readSession, isAnswer, now)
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
  const sourceTabs = screen?.is === 'inbox' ? screen.tabs : []
  const tabs = host.tabCounts.draw(sourceTabs, moved.motion, now, isFirst)
  const read = !isZoomed && ui.tab === 'overview' && !ui.isHelpShown ? page.readSession : null
  const room = moved.nextAt === null ? paint.listRoom : null
  host.look.status.drew(
    !isZoomed && screen?.is === 'inbox'
      ? statusDrawn(page.entry, read, screen.view, moved.blocks, host.heights, room)
      : null,
    now,
  )
  host.timeLeft = timeLeftDraws(moved.blocks, host.timeLeft, now)
  paint.timeLeft = host.timeLeft

  const listPlace = helpShown ? 'help' : isGroup ? 'group' : isAll ? 'all' : activeTab
  const jumpRow = jumpTarget === null ? -1 : moved.blocks.findIndex(b => b.id === jumpTarget)
  const topRow = jumpRow >= 0 ? jumpRow : null
  if (!isForming) {
    if (topRow !== null) host.scroll?.scrollToTop(listPlace, topRow)
    if (jumpTarget !== null) host.scopes.pendingScrollBlockId = null
  }

  const listInput = (listCx: Context) => {
    if (isZoomed) return host.scopes.sentReplies.useList()
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew) page.apply([{ type: 'list-input' }], listCx)
  }

  const zoomedHeader =
    isZoomed && !helpShown && scoped?.header
      ? zoomedHeaderEl(
          scoped.header,
          activeSessionKey ? escapeCx => host.scopes.enterSingleSession(activeSessionKey, escapeCx) : null,
          (jump, jumpCx) => host.scopes.jumpTo(jump, jumpCx),
          paint,
        )
      : null

  const drawn = inboxScreenEl({
    root,
    focus: host.focus,
    showTopTabs: !isZoomed && inboxScreen !== null,
    zoomedHeader,
    footerTabs,
    footerAncestors,
    footerExtra,
    listPlace,
    tabs,
    banners: screen?.is === 'inbox' ? screen.banners : [],
    trimmedNote: !isZoomed && screen?.is === 'inbox' ? screen.trimmedNote : null,
    blocks: moved.blocks,
    topRow,
    isHelpShown: helpShown,
    tab: activeTab,
    paint,
    scroll: host.scroll,
    cx,
    onKey: (keystroke, keyCx) =>
      host.onKey({ page, tabs: sourceTabs, blocks: shown, isZoomed, footer }, keystroke, keyCx),
    onListHeight: onSize(host, 'listHeight', s => s.height),
    onListUse: listInput,
    onListClick: () => {
      const field = isFieldDrawn(isZoomed ? host.scopes.typing : page.ui.typing, helpShown) ? host.input : null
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
    host.reflow.nextAt,
    scoped?.wakeAt ?? null,
    jumpTarget === null ? null : now + NEXT_FRAME_MS,
  ])
  if (wakeAt !== null) host.drawTimer = cx.timer.after(Math.max(0, wakeAt - now), c => c.notify())

  return drawn
}
