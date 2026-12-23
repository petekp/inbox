import type { HereIo } from './run-here'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import type { TextareaState } from 'gpui-base'
import { bannerOf } from '../../core/view/banners'
import type { BannerView } from '../../core/view/banners'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { Block, Button } from './blocks'
import { NO_DRAW, drawOf, fieldHints, isAnswerDraw } from './controller'
import { helpBlocks } from './draw-help'
import { messagePageBlocks } from './draw-coordinator'
import { bannerBlocks } from './draw-scoped-tree'
import type { TabCell } from './draw'
import { copied, nextMemory, type DrawMemory } from './draw-memory'
import { fittedScreen } from './fetched'
import type { Followed } from './follow'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import type { ListPlace } from './list-places'
import { moveRows } from './motion'
import { clickOwnTitle, listOf, type DrawnOn } from './page-rows'
import { ownTabCells } from './page-tabs'
import { barEl, otherTerminalEl } from './paint-bar'
import { listScreenEl, messageScreenEl, rootScreenEl, type PageTop } from './paint-screen'
import type { ListScroll } from './paint-list'
import { EDGE, END_SPACE, onSize, paneFit } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PanePages } from './pane-pages'
import type { PaneWidth } from './pane-width'
import type { Redraw } from './redraw'
import type { RefusalNotice } from './refusal-notice'
import { CODEX_ON_SHARED_DAEMON, helpVersionOf } from './screen'
import { LIST_INPUT_STEP_MS, statusDrawn } from './status-look'
import type { LookReports } from './look-reports'
import { timeLeftDraws } from './time-left'
import { nextDrawAt } from './wake'

/** Hosts the GPUI element tree and motion pass for `Inbox.render()`. */
type InboxRenderHost = {
  /** The pages for this draw to show. */
  nextPages(): PanePages
  /** What runs on the terminal the look follows. */
  atTerminal: Followed
  paneWidth: number
  width: PaneWidth
  listHeight: number | null
  input: { rowId: string; state: TextareaState; hasKeys: boolean } | null
  drawn: DrawMemory
  focus: FocusHandle | null
  movedAt: number
  notice: RefusalNotice
  redraw: Redraw
  look: LookReports
  scroll: ListScroll | null
  /** Whether the open text field went while the person typed in it. */
  isFieldLost: boolean
  turned(cx: Context): void
  movePage(place: string, move: (pages: PanePages) => void, cx: Context): void
  takeKeys(cx: Context): void
  focusTerminal(terminal?: string): void
  hereIo(projectFolder: string | null, machine: string | null, cx: Context): HereIo
  /** Presses `button` on the page and list it was drawn on. */
  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: Context): void
  onKey(drawn: DrawnKeys, key: string, cx: Context): void
}

/** What a key acts on: the page one draw showed, with its tabs and blocks. */
export type DrawnKeys = DrawnOn & {
  tabs: TabCell[]
  blocks: Block[]
  isHelpShown: boolean
  /** The row whose text field was open, or null. */
  typing: string | null
  /** Names the page on top at the draw. */
  place: string
}

/** The note at the top of All for a followed Codex the look cannot place, whose own page would say so. */
const terminalNotes = (at: Followed): Block[] =>
  at.is === 'no-inbox' && at.isCodexOnSharedDaemon
    ? [
        {
          kind: 'note',
          id: 'codex-on-shared-server',
          text: CODEX_ON_SHARED_DAEMON,
          tone: 'muted',
          isHead: false,
          isAtEdge: true,
          isStrong: false,
          depth: 0,
        },
      ]
    : []

/** Says why keys do nothing once the open field went while the person typed in it. */
const FIELD_LOST = 'Your reply field closed. Press esc to use the keys.'

const bannersOf = (own: BannerView[], refusal: string | null): BannerView[] =>
  refusal === null ? own : [bannerOf('press-failed', refusal), ...own]

export function renderInboxView(
  host: InboxRenderHost,
  env: { t: Theme; mono: string; zoom: number },
  cx: Context,
): Element {
  const { t, mono, zoom } = env
  const now = Date.now()
  const pages = host.nextPages()
  const { page, isHelpShown, isInboxShown } = pages
  const { ui } = page
  const shownList = isHelpShown ? null : pages.shown
  const list = shownList?.list ?? null
  const last = host.drawn
  const next = nextMemory(last)
  const status = copied(host.look.status)
  next.heights.startDraw()
  const view = page.viewCache.drawn(now, cx)
  const { under } = pages
  const runRows = isInboxShown && under ? under.list.rows(pages.sessions, under.scope, ui.tab, now) : null
  const runBlocks = runRows?.under ?? null
  const look = {
    page,
    followed: pages.followed,
    under: runBlocks,
    paneWidth: host.paneWidth,
    listHeight: host.listHeight,
  }
  const fitted = isInboxShown ? fittedScreen(look, ui, view, now, zoom) : null
  const fit = fitted?.fit ?? paneFit(host, zoom, false)
  const screen = fitted?.screen ?? null
  const inbox = screen?.is === 'inbox' ? screen : null
  const scoped = shownList ? shownList.list.rows(pages.sessions, shownList.scope, ui.tab, now) : null
  const rows = scoped?.drawn ?? null
  next.pages = pages
  next.view = isInboxShown ? view : null
  next.terminal = host.atTerminal.is === 'no-terminal' ? null : host.atTerminal.terminal
  next.runTimes = runBlocks?.times ?? []
  const activeTab = isInboxShown ? ui.tab : 'overview'
  const pageName = page.homeKey ?? pages.top.is
  const shownName = isHelpShown ? 'help' : list ? 'list' : ui.tab
  const tracksOf = `${pageName} ${shownName}`
  // A move starts again in the draw after a stopped one, and its first draws are the longest. Skipping it lets one finish.
  const isFirst = tracksOf !== last.tracksOf || host.redraw.isAfterStop || list?.isOpening === true
  const resized = next.heights.takeResized()
  let isForming = false
  const { place } = pages
  const drawnOn = {
    page,
    list,
    runs: under && runBlocks ? { list: under.list, ids: runBlocks.ids } : null,
    isHelpShown,
    place,
    typing: isHelpShown ? null : rows ? rows.typing : (runRows?.drawn.typing ?? pages.typingOn(page)),
  }
  const listScroll = list || runBlocks ? host.scroll : null
  const takeKeys = (keysCx: Context) => {
    const field = isHelpShown ? null : host.input
    if (field) field.state.focus()
    else host.takeKeys(keysCx)
  }
  const paint: Paint = {
    t,
    mono,
    takeKeys,
    press: (b, pressCx, isAll) => host.pressButton(drawnOn, b, { isKey: false, isAll: isAll === true }, pressCx),
    collapse: (id, isCollapsed, rowCx, isAll) => {
      const rowList = listOf(drawnOn, id)
      if (rowList) rowList.toggleCollapse(id, rowCx)
      else clickOwnTitle(drawnOn, { id, isCollapsed, isAll: isAll === true }, rowCx)
    },
    select: (id, rowCx) => {
      const rowList = listOf(drawnOn, id)
      if (rowList) rowList.selectRow(id, rowCx)
      else clickOwnTitle(drawnOn, { id, isCollapsed: false, isAll: false }, rowCx)
    },
    pick: (tab, pickCx) => host.movePage(place, to => to.pick(tab, pickCx), pickCx),
    open: (key, openCx) => host.movePage(place, to => to.open(key, openCx), openCx),
    leftKey: pages.stack.leftKey,
    motion: new Map(),
    heights: next.heights,
    isAtOnce: key => isForming || resized.has(key),
    sizeReport: (key, isWidthDrawn, blockId) => {
      next.heights.drawn(key)
      return (size, measureCx) =>
        host.drawn.heights.measure(key, size, zoom, isWidthDrawn, blockId) && measureCx.notify()
    },
    now,
    newRows: newRowsOf(ui),
    closedSeen: new Map(Object.entries(ui.closedSeen)),
    tab: activeTab,
    timeLeft: new Map(),
    input: rowId => (host.input?.rowId === rowId ? host.input.state : null),
    ...fit,
    fades: next.fades,
    boxes: next.boxes,
    insets: next.insets,
    reflow: next.reflow,
    unseen: next.unseen,
    partsOf: null,
    wasLeftOut: () => false,
    idScope: '',
  }
  host.width.windowWidth = window.viewport_size().width
  const takeWidth = onSize(host, 'paneWidth', s => s.width)
  const root = rootScreenEl(t, (size, sizeCx) => {
    host.width.measured(size.width, sizeCx)
    takeWidth(size, sizeCx)
  })

  const { bar, otherTerminal } = pages
  const hasTabs = !isHelpShown && page.key !== null && (runBlocks !== null || inbox !== null)
  const cells = hasTabs ? ownTabCells(view, runBlocks, ui) : []
  const topOf = (motion: Paint['motion'], isTopFirst: boolean, refusal: string | null): PageTop => ({
    bar: barEl(
      {
        bar,
        isHelpShown,
        onBack: backCx => host.movePage(place, to => to.back(backCx), backCx),
        onHelp: helpCx => host.movePage(place, to => to.toggleHelp(helpCx), helpCx),
      },
      paint,
    ),
    tabs: next.tabCounts.draw(cells, motion, now, isTopFirst),
    otherTerminal:
      otherTerminal !== null && !isHelpShown ? otherTerminalEl(() => host.focusTerminal(otherTerminal), paint) : null,
    banners: bannersOf(inbox?.banners ?? [], refusal),
    note: host.isFieldLost ? FIELD_LOST : (inbox?.trimmedNote ?? null),
  })
  const finish = (wakeAt: number | null, listPlace: ListPlace | null, blocks: readonly Block[]) => {
    host.drawn = next
    host.look.status = status
    const cameFrom = pages.cameFrom(blocks)
    if (scoped) list?.drew(scoped)
    if (runRows) under?.list.drew(runRows)
    host.turned(cx)
    if (listPlace !== null) host.scroll?.drew(cx, listPlace, blocks, isInboxShown ? page.takeRevealed() : cameFrom)
    host.redraw.ends(wakeAt === null ? null : wakeAt - now, cx)
  }

  if (screen?.is === 'message' && runBlocks === null) {
    next.timeLeft = new Map()
    next.tracksOf = ''
    next.blocks = []
    next.lastDraw = { ...NO_DRAW, tab: ui.tab }
    status.drew(null, now)
    const refusal = host.notice.draw(() => false, now)
    const message = next.message.draw(screen.message, paint, key => resized.has(key))
    const drawn = messageScreenEl({
      root,
      focus: host.focus,
      top: topOf(new Map(), true, refusal?.text ?? null),
      message: message.el,
      paint,
      onKey: (key, keyCx) => host.onKey({ ...drawnOn, tabs: cells, blocks: [] }, key, keyCx),
    })
    next.boxes.drew()
    next.insets.drew(now)
    const wakes = [next.fades.drew(), message.nextAt, refusal?.endsAt ?? null].filter(at => at !== null)
    finish(wakes.length > 0 ? Math.min(...wakes) : null, null, [])
    return drawn
  }
  next.message.forget()
  const sourceBlocks = isHelpShown
    ? helpBlocks(helpVersionOf(page.readSession))
    : scoped
      ? [
          ...(pages.top.is === 'all' ? terminalNotes(host.atTerminal) : []),
          ...bannerBlocks(scoped.banners),
          ...scoped.blocks,
        ]
      : screen?.is === 'message' && runBlocks !== null
        ? messagePageBlocks(screen.message, runBlocks, ui.tab)
        : (inbox?.blocks ?? [])
  const shown = next.spentLeaves.drew(sourceBlocks, now, isFirst)
  next.blocks = shown
  next.hints = fieldHints(shown)
  const thisDraw = drawOf(
    activeTab,
    inbox?.waits ?? [],
    isInboxShown ? page.queue.outs : [],
    isInboxShown ? page.read : null,
  )
  const isAnswer = isInboxShown && isAnswerDraw(last.lastDraw, thisDraw, page.entry?.view ?? null)
  next.lastDraw = thisDraw
  const isOwnMove = host.movedAt > last.tracks.drawnAt
  const isInput = isAnswer || isOwnMove
  isForming = next.heights.isForming(isFirst, now, isInput)
  const lastAbove = isFirst ? NO_LINES_ABOVE : last.linesAbove
  const isAnsweredOnly = isAnswer && !isOwnMove
  const held = holdLinesAbove(shown, lastAbove, now, isForming, isOwnMove, next.fades)
  const fetched = next.fetched.drew(isInboxShown ? page.readSession : null, isAnswer, now)
  const moved = moveRows(
    held.blocks,
    last.tracks,
    now,
    isFirst,
    isInput,
    next.heights,
    fetched,
    isForming,
    isAnsweredOnly,
  )
  next.linesAbove = heldAsDrawn(held, lastAbove, moved)
  next.tracks = moved.tracks
  next.tracksOf = tracksOf
  paint.motion = moved.motion
  const refusal = host.notice.draw(id => shown.some(b => b.id === id), now)
  const top = topOf(moved.motion, isFirst, refusal?.text ?? null)
  const read = ui.tab === 'overview' ? page.readSession : null
  const room = moved.nextAt === null ? paint.listRoom : null
  status.drew(inbox ? statusDrawn(page.entry, read, inbox.view, moved.blocks, next.heights, room) : null, now)
  next.timeLeft = timeLeftDraws(moved.blocks, last.timeLeft, now)
  paint.timeLeft = next.timeLeft

  const pagePlace: ListPlace = page.homeKey === null ? 'all' : (host.scroll?.placeOf(page.homeKey, ui.tab) ?? 'all')
  next.unseen.look(isHelpShown ? null : (host.scroll?.readAt(pagePlace) ?? null))
  if (listScroll) {
    const { y, height } = listScroll.readAt(pagePlace)
    const heightBeforeRead = (host.listHeight ?? window.viewport_size().height) / zoom
    const listView = {
      place: pagePlace,
      y,
      height: height > 0 ? height : heightBeforeRead,
      start: EDGE,
      end: END_SPACE,
      wrapsAt: `${host.paneWidth} ${zoom}`,
    }
    const lastDrawn = next.near.lastDrawn
    paint.wasLeftOut = id => lastDrawn !== null && !lastDrawn.has(id)
    paint.partsOf = items =>
      next.near.partsOf(items, listView, moved.tracks, now, { isFirst, isLastTry: host.redraw.isLastTry })
  } else next.near.forget()
  const listInput = (listCx: Context) => {
    if (list) return list.sentReplies.useList()
    if (runRows) under?.list.sentReplies.useList()
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew && isInboxShown) page.apply([{ type: 'list-input' }], listCx)
  }

  const listPlace = isHelpShown ? 'help' : pagePlace
  const drawn = listScreenEl({
    root,
    focus: host.focus,
    top,
    listPlace,
    blocks: moved.blocks,
    paint,
    scroll: host.scroll,
    onKey: (key, keyCx) => host.onKey({ ...drawnOn, tabs: cells, blocks: shown }, key, keyCx),
    onListHeight: onSize(host, 'listHeight', s => s.height),
    onListUse: listInput,
    onListClick: takeKeys,
  })
  next.boxes.drew()
  next.insets.drew(now)
  const wakeAt = nextDrawAt(now, moved, [
    next.fades.drew(),
    held.nextAt,
    next.tabCounts.nextAt,
    next.insets.nextAt,
    next.reflow.nextAt,
    next.near.nextAt,
    scoped?.wakeAt ?? null,
    runRows?.wakeAt ?? null,
    refusal?.endsAt ?? null,
  ])
  finish(wakeAt, listPlace, moved.blocks)

  return drawn
}
