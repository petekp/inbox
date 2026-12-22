import type { HereIo } from './run-here'
import type { Context, Element, FocusHandle } from 'gpui-kit'
import type { TextareaState } from 'gpui-base'
import { bannerOf } from '../../core/view/banners'
import type { BannerView } from '../../core/view/banners'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { ShownGroup } from './background'
import type { Block, Button } from './blocks'
import type { BoxAims } from './box-aims'
import type { InsetWraps } from './inset-wraps'
import type { ReflowHold } from './reflow-hold'
import { NO_DRAW, drawOf, fieldHints, isAnswerDraw, titleClickEvents } from './controller'
import type { LastDraw } from './controller'
import { helpBlocks } from './draw-help'
import { bannerBlocks } from './draw-scoped-tree'
import type { TabCell } from './draw'
import { FetchedReads, fittedScreen } from './fetched'
import type { Followed } from './follow'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import type { LinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import { HeldFades } from './held-fades'
import { Heights } from './heights'
import type { ListPlace } from './list-places'
import { moveRows } from './motion'
import { ownTabCells, withGroupTab } from './page-tabs'
import { barEl, otherTerminalEl, type BackCount } from './paint-bar'
import { listScreenEl, messageScreenEl, rootScreenEl, type PageTop } from './paint-screen'
import type { ListScroll } from './paint-list'
import type { MessageLook } from './paint-message'
import { EDGE, END_SPACE, onSize, paneFit } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PanePages } from './pane-pages'
import type { PaneWidth } from './pane-width'
import type { RefusalNotice } from './refusal-notice'
import { scopedViewOf } from './scope'
import type { ScopedList } from './scoped-list'
import { CODEX_ON_SHARED_DAEMON, helpVersionOf } from './screen'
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
  pages: PanePages
  /** What runs on the terminal the look follows. */
  atTerminal: Followed
  paneWidth: number
  width: PaneWidth
  listHeight: number | null
  input: { rowId: string; state: TextareaState; hasKeys: boolean } | null
  tracks: Tracks
  tracksOf: string
  tabCounts: TabCounts
  backCounts: TabCounts<BackCount>
  heights: Heights
  blocks: Block[]
  hints: Record<string, string>
  lastDraw: LastDraw
  timeLeft: ReadonlyMap<string, TimeLeft>
  linesAbove: LinesAbove
  focus: FocusHandle | null
  movedAt: number
  shownGroup: ShownGroup | null
  notice: RefusalNotice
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
  /** Whether the open text field is not the one the page has open. */
  isFieldStale(): boolean
  /** Whether the open text field went while the person typed in it. */
  isFieldLost: boolean
  syncInput(isMove: boolean, isByPerson: boolean, hadKeys: boolean): void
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
  const { pages } = host
  const { page, isHelpShown, isInboxShown } = pages
  const { ui } = page
  const shownList = isHelpShown ? null : pages.shown
  const list = shownList?.list ?? null
  host.drawTimer?.cancel()
  host.drawTimer = null
  host.heights.startDraw()
  const view = page.viewCache.drawn(now, cx)
  const look = { page, followed: pages.followed, paneWidth: host.paneWidth, listHeight: host.listHeight }
  const fitted = isInboxShown ? fittedScreen(look, ui, view, now, zoom) : null
  const fit = fitted?.fit ?? paneFit(host, zoom, false)
  const screen = fitted?.screen ?? null
  const scopedView = shownList && scopedViewOf(pages.sessions, shownList.scope)
  const scoped = scopedView && list ? list.draw(scopedView, now, pages.sessions.followedKey) : null
  host.shownGroup =
    scopedView && list && scopedView.scope.kind === 'fleet'
      ? {
          view: scopedView,
          rootKey: scopedView.scope.rootKey,
          areFindingsOpen: list.expandedFolds.has('all-finds'),
        }
      : null
  if (host.isFieldStale()) {
    const hadKeys = host.input?.hasKeys ?? false
    // GPUI cannot move focus during render.
    cx.timer.after(0, next => {
      host.syncInput(false, false, hadKeys)
      next.notify()
    })
  }
  const activeTab = isInboxShown ? ui.tab : 'overview'
  const pageName = page.homeKey ?? pages.top.is
  const shownName = isHelpShown ? 'help' : list ? 'list' : ui.tab
  const tracksOf = `${pageName} ${shownName}`
  const isFirst = tracksOf !== host.tracksOf
  const resized = host.heights.takeResized()
  let isForming = false
  const { place } = pages
  const moveFrom = <A extends unknown[]>(move: (...args: A) => void) => {
    return (...args: A): void => {
      if (pages.place === place) move(...args)
    }
  }
  const drawnOn = {
    page,
    list,
    isHelpShown,
    place,
    typing: isHelpShown ? null : list ? list.typing : pages.typingOn(page),
  }
  const listScroll = list ? host.scroll : null
  const paint: Paint = {
    t,
    mono,
    press: (b, pressCx, isAll) => host.pressButton({ page, list }, b, { isKey: false, isAll: isAll === true }, pressCx),
    collapse: (id, isCollapsed, collapseCx, isAll) =>
      list
        ? list.toggleCollapse(id, collapseCx)
        : page.apply(titleClickEvents(page.ui, id, isCollapsed, isAll === true), collapseCx),
    select: (id, selectCx) =>
      list ? list.selectRow(id, selectCx) : page.apply(titleClickEvents(page.ui, id, false, false), selectCx),
    pick: moveFrom((tab, pickCx) => pages.pick(tab, pickCx)),
    open: moveFrom((key, openCx) => pages.open(key, openCx)),
    leftKey: pages.stack.leftKey,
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
    partsOf: null,
    idScope: '',
  }
  host.width.windowWidth = window.viewport_size().width
  const takeWidth = onSize(host, 'paneWidth', s => s.width)
  const root = rootScreenEl(t, (size, sizeCx) => {
    host.width.measured(size.width, sizeCx)
    takeWidth(size, sizeCx)
  })

  const { bar, otherTerminal, hasGroup } = pages
  const hasTabs = !isHelpShown && page.key !== null && (hasGroup || screen?.is === 'inbox')
  const own = hasTabs ? ownTabCells(view, ui) : []
  const cells = hasTabs && hasGroup ? withGroupTab(own, pages.groupAsks, list !== null) : own
  const backCells: BackCount[] = bar.back
    ? [{ id: 'back', badge: bar.back.asks > 0 ? String(bar.back.asks) : null }]
    : []
  const topOf = (motion: Paint['motion'], isTopFirst: boolean, refusal: string | null): PageTop => ({
    bar: barEl(
      {
        bar,
        count: host.backCounts.draw(backCells, motion, now, isTopFirst)[0] ?? null,
        isHelpShown,
        onBack: moveFrom(backCx => pages.back(backCx)),
        onHelp: moveFrom(helpCx => pages.toggleHelp(helpCx)),
      },
      paint,
    ),
    tabs: host.tabCounts.draw(cells, motion, now, isTopFirst),
    otherTerminal:
      otherTerminal !== null && !isHelpShown ? otherTerminalEl(() => host.focusTerminal(otherTerminal), paint) : null,
    banners: bannersOf(screen?.is === 'inbox' ? screen.banners : [], refusal),
    note: host.isFieldLost ? FIELD_LOST : screen?.is === 'inbox' ? screen.trimmedNote : null,
  })
  const wakeAfter = (wakeAt: number | null) => {
    if (wakeAt !== null) host.drawTimer = cx.timer.after(Math.max(0, wakeAt - now), c => c.notify())
  }

  if (screen?.is === 'message') {
    host.timeLeft = new Map()
    host.tracksOf = ''
    host.blocks = []
    host.lastDraw = { ...NO_DRAW, tab: ui.tab }
    host.look.status.drew(null, now)
    const refusal = host.notice.draw(() => false, now)
    const message = host.message.draw(screen.message, paint, key => resized.has(key))
    const drawn = messageScreenEl({
      root,
      focus: host.focus,
      top: topOf(new Map(), true, refusal?.text ?? null),
      message: message.el,
      paint,
      onKey: (key, keyCx) => host.onKey({ ...drawnOn, tabs: cells, blocks: [] }, key, keyCx),
    })
    host.boxes.drew()
    host.insets.drew(now)
    const wakes = [host.fades.drew(), message.nextAt, refusal?.endsAt ?? null].filter(at => at !== null)
    wakeAfter(wakes.length > 0 ? Math.min(...wakes) : null)
    return drawn
  }
  host.message.forget()
  const sourceBlocks = isHelpShown
    ? helpBlocks(helpVersionOf(page.readSession), hasGroup)
    : scoped
      ? [
          ...(pages.top.is === 'all' ? terminalNotes(host.atTerminal) : []),
          ...bannerBlocks(scoped.banners),
          ...scoped.blocks,
        ]
      : (screen?.blocks ?? [])
  const shown = host.spentLeaves.drew(sourceBlocks, now, isFirst)
  host.blocks = shown
  host.hints = fieldHints(shown)
  const thisDraw = drawOf(
    activeTab,
    screen?.waits ?? [],
    isInboxShown ? page.queue.outs : [],
    isInboxShown ? page.read : null,
  )
  const isAnswer = isInboxShown && isAnswerDraw(host.lastDraw, thisDraw, page.entry?.view ?? null)
  host.lastDraw = thisDraw
  const isOwnMove = host.movedAt > host.tracks.drawnAt
  const isInput = isAnswer || isOwnMove
  isForming = host.heights.isForming(isFirst, now, isInput)
  const lastAbove = isFirst ? NO_LINES_ABOVE : host.linesAbove
  const isAnsweredOnly = isAnswer && !isOwnMove
  const held = holdLinesAbove(shown, lastAbove, now, isForming, isOwnMove, host.fades)
  const fetched = host.fetched.drew(isInboxShown ? page.readSession : null, isAnswer, now)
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
  const refusal = host.notice.draw(id => shown.some(b => b.id === id), now)
  const top = topOf(moved.motion, isFirst, refusal?.text ?? null)
  const read = ui.tab === 'overview' ? page.readSession : null
  const room = moved.nextAt === null ? paint.listRoom : null
  host.look.status.drew(
    screen ? statusDrawn(page.entry, read, screen.view, moved.blocks, host.heights, room) : null,
    now,
  )
  host.timeLeft = timeLeftDraws(moved.blocks, host.timeLeft, now)
  paint.timeLeft = host.timeLeft

  const tabShown = list ? 'group' : ui.tab
  const pagePlace: ListPlace = page.homeKey === null ? 'all' : (host.scroll?.placeOf(page.homeKey, tabShown) ?? 'all')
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
    paint.partsOf = items => listScroll.near.partsOf(items, listView, moved.tracks, now, isFirst)
  } else host.scroll?.near.forget()
  const listInput = (listCx: Context) => {
    if (list) return list.sentReplies.useList()
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew && isInboxShown) page.apply([{ type: 'list-input' }], listCx)
  }

  const drawn = listScreenEl({
    root,
    focus: host.focus,
    top,
    listPlace: isHelpShown ? 'help' : pagePlace,
    blocks: moved.blocks,
    paint,
    scroll: host.scroll,
    cx,
    onKey: (key, keyCx) => host.onKey({ ...drawnOn, tabs: cells, blocks: shown }, key, keyCx),
    onListHeight: onSize(host, 'listHeight', s => s.height),
    onListUse: listInput,
    onListClick: clickCx => {
      const field = isHelpShown ? null : host.input
      if (field) field.state.focus()
      else host.takeKeys(clickCx)
    },
  })
  host.boxes.drew()
  host.insets.drew(now)
  wakeAfter(
    nextDrawAt(now, moved, [
      host.fades.drew(),
      held.nextAt,
      host.tabCounts.nextAt,
      host.backCounts.nextAt,
      host.insets.nextAt,
      host.reflow.nextAt,
      host.scroll?.near.nextAt ?? null,
      scoped?.wakeAt ?? null,
      refusal?.endsAt ?? null,
    ]),
  )

  return drawn
}
