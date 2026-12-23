import type { HereIo } from './run-here'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { bannerOf } from '../../core/view/banners'
import type { BannerView } from '../../core/view/banners'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { Block, Button } from './blocks'
import { NO_DRAW, drawOf, fieldHints, isAnswerDraw, titleClickEvents } from './controller'
import { helpBlocks } from './draw-help'
import { bannerBlocks } from './draw-scoped-tree'
import type { TabCell } from './draw'
import { copied, nextMemory, type DrawMemory } from './draw-memory'
import { fittedScreen } from './fetched'
import type { Followed } from './follow'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import type { ListPlace } from './list-places'
import { moveRows } from './motion'
import { ownTabCells, withGroupTab } from './page-tabs'
import { barEl, otherTerminalEl } from './paint-bar'
import type { OpenField } from './paint-field'
import { listPageEls, messagePageEls, rootScreenEl, type PageTop } from './paint-screen'
import { leavingPaint, pagesEl, type DrawAgain, type LeavingViews } from './paint-slide'
import type { ListScroll } from './paint-list'
import { EDGE, END_SPACE, onSize, paneFit } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PanePages } from './pane-pages'
import type { PaneWidth } from './pane-width'
import type { Redraw } from './redraw'
import type { RefusalNotice } from './refusal-notice'
import type { ScopedList } from './scoped-list'
import { CODEX_ON_SHARED_DAEMON, helpVersionOf } from './screen'
import type { SessionPage } from './session-page'
import { slideAt, slideNextAt } from './slide'
import { LIST_INPUT_STEP_MS, statusDrawn } from './status-look'
import type { LookReports } from './look-reports'
import type { DrawnTab } from './tab-counts'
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
  input: OpenField | null
  drawn: DrawMemory
  focus: FocusHandle | null
  movedAt: number
  notice: RefusalNotice
  redraw: Redraw
  look: LookReports
  scroll: ListScroll | null
  leaving: LeavingViews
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

/** The page a draw showed, and its list of sessions, or null on a session's own tabs. */
export type DrawnOn = { page: SessionPage; list: ScopedList | null }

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
  next.heights.startDraw(last.slide.length > 1)
  const view = page.viewCache.drawn(now, cx)
  const look = { page, followed: pages.followed, paneWidth: host.paneWidth, listHeight: host.listHeight }
  const fitted = isInboxShown ? fittedScreen(look, ui, view, now, zoom) : null
  const fit = fitted?.fit ?? paneFit(host, zoom, false)
  const screen = fitted?.screen ?? null
  const scoped = shownList ? shownList.list.draw(pages.sessions, shownList.scope, now) : null
  const scopedView = scoped?.view ?? null
  const rows = scoped?.drawn ?? null
  next.pages = pages
  next.view = isInboxShown ? view : null
  next.terminal = host.atTerminal.is === 'no-terminal' ? null : host.atTerminal.terminal
  next.shownGroup =
    scopedView && list && scopedView.scope.kind === 'fleet'
      ? {
          view: scopedView,
          rootKey: scopedView.scope.rootKey,
          areFindingsOpen: list.expandedFolds.has('all-finds'),
        }
      : null
  const activeTab = isInboxShown ? ui.tab : 'overview'
  const pageName = page.homeKey ?? pages.top.is
  const shownName = isHelpShown ? 'help' : list ? 'list' : ui.tab
  const tracksOf = `${pageName} ${shownName}`
  // A move starts again in the draw after a stopped one, and its first draws are the longest. Skipping it lets one finish.
  const isFirst = tracksOf !== last.tracksOf || host.redraw.isAfterStop
  const resized = next.heights.takeResized()
  let isForming = false
  const { place } = pages
  const width = host.paneWidth / zoom
  const canSlide = Number.isFinite(width) && !host.redraw.isAfterStop
  const { place: from } = last.pages
  const turn = canSlide ? pages.turn : null
  const pageMove = place === from ? null : { from, to: place, turn, view: host.leaving.last }
  next.slide = slideAt(last.slide, pageMove, now)
  const isSliding = next.slide.length > 1
  const drawnOn = {
    page,
    list,
    isHelpShown,
    place,
    typing: isHelpShown ? null : rows ? rows.typing : pages.typingOn(page),
  }
  const listScroll = list ? host.scroll : null
  const takeKeys = (keysCx: Context) => {
    const field = isHelpShown ? null : host.input
    if (field) field.state.focus()
    else host.takeKeys(keysCx)
  }
  const paint: Paint = {
    t,
    mono,
    takeKeys,
    press: (b, pressCx, isAll) => host.pressButton({ page, list }, b, { isKey: false, isAll: isAll === true }, pressCx),
    collapse: (id, isCollapsed, collapseCx, isAll) =>
      list
        ? list.toggleCollapse(id, collapseCx)
        : page.apply(titleClickEvents(page.ui, id, isCollapsed, isAll === true), collapseCx),
    select: (id, selectCx) =>
      list ? list.selectRow(id, selectCx) : page.apply(titleClickEvents(page.ui, id, false, false), selectCx),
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
  const root = (page: Element[], onKey: (key: string, keyCx: Context) => void): Element =>
    rootScreenEl(t, (size, sizeCx) => {
      host.width.measured(size.width, sizeCx)
      takeWidth(size, sizeCx)
    })
      .when(host.focus !== null, e => (host.focus ? e.track_focus(host.focus) : e))
      .on_key_down((event, keyCx) => onKey(event.keystroke, keyCx))
      .children(pagesEl(next.slide, width, page, t))

  const { bar, otherTerminal, hasGroup } = pages
  const hasTabs = !isHelpShown && page.key !== null && (hasGroup || screen?.is === 'inbox')
  const own = hasTabs ? ownTabCells(view, ui) : []
  const cells = hasTabs && hasGroup ? withGroupTab(own, pages.groupAsks, list !== null) : own
  const topOf = (tabs: DrawnTab[], refusal: string | null, paint: Paint): PageTop => ({
    bar: barEl(
      {
        bar,
        isHelpShown,
        onBack: backCx => host.movePage(place, to => to.back(backCx), backCx),
        onHelp: helpCx => host.movePage(place, to => to.toggleHelp(helpCx), helpCx),
      },
      paint,
    ),
    tabs,
    otherTerminal:
      otherTerminal !== null && !isHelpShown ? otherTerminalEl(() => host.focusTerminal(otherTerminal), paint) : null,
    banners: bannersOf(screen?.is === 'inbox' ? screen.banners : [], refusal),
    note: host.isFieldLost ? FIELD_LOST : screen?.is === 'inbox' ? screen.trimmedNote : null,
  })
  const finish = (
    wakeAt: number | null,
    listPlace: ListPlace | null,
    blocks: readonly Block[],
    drawAgain: DrawAgain,
  ) => {
    host.drawn = next
    host.look.status = status
    if (scoped) list?.drew(scoped)
    host.turned(cx)
    host.leaving.drew(cx, next.slide, drawAgain)
    if (listPlace !== null) host.scroll?.drew(cx, listPlace, blocks, isInboxShown ? page.takeRevealed() : null)
    const wakes = [wakeAt, slideNextAt(next.slide, now)].filter(at => at !== null)
    host.redraw.ends(wakes.length === 0 ? null : Math.min(...wakes) - now, cx)
  }

  if (screen?.is === 'message') {
    next.timeLeft = new Map()
    next.tracksOf = ''
    next.blocks = []
    next.lastDraw = { ...NO_DRAW, tab: ui.tab }
    status.drew(null, now)
    const refusal = host.notice.draw(() => false, now)
    const message = next.message.draw(screen.message, paint, key => resized.has(key))
    const tabs = next.tabCounts.draw(cells, new Map(), now, true)
    const drawn = root(
      messagePageEls({ top: topOf(tabs, refusal?.text ?? null, paint), message: message.el, paint }),
      (key, keyCx) => host.onKey({ ...drawnOn, tabs: cells, blocks: [] }, key, keyCx),
    )
    const { message: shownMessage } = screen
    const drawAgain = () => {
      const still = leavingPaint(paint, next, null)
      const again = copied(next.message).draw(shownMessage, still, () => true)
      return v_flex()
        .size_full()
        .children(messagePageEls({ top: topOf(tabs, refusal?.text ?? null, still), message: again.el, paint: still }))
    }
    next.boxes.drew()
    next.insets.drew(now)
    const wakes = [next.fades.drew(), message.nextAt, refusal?.endsAt ?? null].filter(at => at !== null)
    finish(wakes.length > 0 ? Math.min(...wakes) : null, null, [], drawAgain)
    return drawn
  }
  next.message.forget()
  const sourceBlocks = isHelpShown
    ? helpBlocks(helpVersionOf(page.readSession), hasGroup)
    : scoped
      ? [
          ...(pages.top.is === 'all' ? terminalNotes(host.atTerminal) : []),
          ...bannerBlocks(scoped.banners),
          ...scoped.blocks,
        ]
      : (screen?.blocks ?? [])
  const shown = next.spentLeaves.drew(sourceBlocks, now, isFirst)
  next.blocks = shown
  next.hints = fieldHints(shown)
  const thisDraw = drawOf(
    activeTab,
    screen?.waits ?? [],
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
  const tabs = next.tabCounts.draw(cells, moved.motion, now, isFirst)
  const read = ui.tab === 'overview' ? page.readSession : null
  const room = moved.nextAt === null ? paint.listRoom : null
  status.drew(screen ? statusDrawn(page.entry, read, screen.view, moved.blocks, next.heights, room) : null, now)
  next.timeLeft = timeLeftDraws(moved.blocks, last.timeLeft, now)
  paint.timeLeft = next.timeLeft

  const tabShown = list ? 'group' : ui.tab
  const pagePlace: ListPlace = page.homeKey === null ? 'all' : (host.scroll?.placeOf(page.homeKey, tabShown) ?? 'all')
  const listPlace = isHelpShown ? 'help' : pagePlace
  next.unseen.look(isHelpShown ? null : (host.scroll?.readAt(pagePlace) ?? null))
  const viewNow = () => {
    const { y, height } = host.scroll?.readAt(listPlace) ?? { y: 0, height: 0 }
    const heightBeforeRead = (host.listHeight ?? window.viewport_size().height) / zoom

    return {
      place: listPlace,
      y,
      height: height > 0 ? height : heightBeforeRead,
      start: EDGE,
      end: END_SPACE,
      wrapsAt: `${host.paneWidth} ${zoom}`,
    }
  }
  if (listScroll) {
    const listView = viewNow()
    const lastDrawn = next.near.lastDrawn
    paint.wasLeftOut = id => lastDrawn !== null && !lastDrawn.has(id)
    paint.partsOf = items =>
      next.near.partsOf(items, listView, moved.tracks, now, {
        isFirst: isFirst || isSliding,
        isLastTry: host.redraw.isLastTry,
      })
  } else next.near.forget()
  const listInput = (listCx: Context) => {
    if (list) return list.sentReplies.useList()
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew && isInboxShown) page.apply([{ type: 'list-input' }], listCx)
  }

  const listPage = { listPlace, blocks: moved.blocks, scroll: host.scroll }
  const drawn = root(
    listPageEls({
      ...listPage,
      isLeaving: false,
      top: topOf(tabs, refusal?.text ?? null, paint),
      paint,
      onListHeight: onSize(host, 'listHeight', s => s.height),
      onListUse: listInput,
      onListClick: takeKeys,
    }),
    (key, keyCx) => host.onKey({ ...drawnOn, tabs: cells, blocks: shown }, key, keyCx),
  )
  const { input: field } = host
  const drawAgain = () => {
    const still = leavingPaint(paint, next, field)
    const near = copied(next.near)
    const partsOf: Paint['partsOf'] = items =>
      near.partsOf(items, viewNow(), moved.tracks, still.now, { isFirst: true, isLastTry: false })
    const p = { ...still, partsOf }
    const nothing = () => {}
    const page = { ...listPage, isLeaving: true, onListHeight: nothing, onListUse: nothing, onListClick: nothing }
    return v_flex()
      .size_full()
      .children(listPageEls({ ...page, top: topOf(tabs, refusal?.text ?? null, p), paint: p }))
  }
  next.boxes.drew()
  next.insets.drew(now)
  const wakeAt = nextDrawAt(now, moved, [
    next.fades.drew(),
    held.nextAt,
    next.tabCounts.nextAt,
    next.insets.nextAt,
    next.reflow.nextAt,
    // Each draw holds up the frames of the slide, so the rows out of view wait for its last draw.
    isSliding ? null : next.near.nextAt,
    scoped?.wakeAt ?? null,
    refusal?.endsAt ?? null,
  ])
  finish(wakeAt, listPlace, moved.blocks, drawAgain)

  return drawn
}
