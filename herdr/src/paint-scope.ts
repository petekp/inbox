import type { Context, FocusHandle } from 'gpui-kit'
import { bannerOf } from '../../core/view/banners'
import type { BannerView } from '../../core/view/banners'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import { selectedIn, type Block, type Button } from './blocks'
import { NO_DRAW, drawOf, fieldHints, hasField, isAnswerDraw } from './controller'
import { helpBlocks } from './draw-help'
import { messagePageBlocks } from './draw-coordinator'
import { bannerBlocks } from './draw-scoped-tree'
import type { TabCell } from './draw'
import { copied, nextMemory, type DrawMemory } from './draw-memory'
import { zoomOf } from './heights'
import { fittedScreen } from './fetched'
import type { Followed } from './follow'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import type { ListPlace } from './list-places'
import type { NearView } from './near-view'
import type { UnseenSpace } from './unseen-space'
import { moveRows } from './motion'
import { clickOwnTitle, hasOwnRow, listOf, type DrawnOn } from './page-rows'
import { ownTabCells } from './page-tabs'
import { barEl, otherTerminalEl } from './paint-bar'
import { SCROLL_FADES } from './paint-chrome'
import { listScreenEl, messageScreenEl, rootScreenEl, type PageTop, type TypedKey } from './paint-screen'
import type { ListScroll } from './paint-list'
import { blockEl } from './paint-blocks'
import type { PaneContext } from './paint-context'
import type { OpenField } from './paint-field'
import { spacedRows } from './paint-space'
import { EDGE, END_SPACE, onSize, paneFit } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { PanePages } from './pane-pages'
import type { Page, PageRow, PageWork, PaneSteps } from './paint-steps'
import type { PaneWidth } from './pane-width'
import type { RefusalNotice } from './refusal-notice'
import { CODEX_ON_SHARED_DAEMON, helpVersionOf } from './screen'
import { LIST_INPUT_STEP_MS, statusDrawn } from './status-look'
import type { LookReports } from './look-reports'
import { timeLeftDraws } from './time-left'
import { nextDrawAt } from './wake'

/** What the pane gives each step that works out its page. */
type InboxRenderHost = {
  /** The pages for this draw to show. */
  nextPages(): PanePages
  /** What runs on the terminal the look follows. */
  atTerminal: Followed
  paneWidth: number
  width: PaneWidth
  listHeight: number | null
  input: Pick<OpenField, 'rowId' | 'owner' | 'state'> | null
  readonly drawn: DrawMemory
  focus: FocusHandle | null
  movedAt: number
  notice: RefusalNotice
  steps: PaneSteps
  look: LookReports
  scroll: ListScroll | null
  /** Whether the open text field went while the person typed in it. */
  isFieldLost: boolean
  turned(cx: PaneContext): void
  movePage(place: string, move: (pages: PanePages) => void, cx: PaneContext): void
  takeKeys(cx: PaneContext): void
  focusTerminal(terminal?: string): void
  /** Presses `button` on the page and list it was drawn on. */
  pressButton(on: DrawnOn, button: Button, by: { isKey: boolean; isAll: boolean }, cx: PaneContext): void
  onKey(drawn: DrawnKeys, key: TypedKey, cx: PaneContext): void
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

/** Whether the draw before the one `near` picks next left out a block. */
const leftOutOf = ({ lastDrawn }: NearView): Paint['wasLeftOut'] => {
  return id => lastDrawn !== null && !lastDrawn.has(id)
}

type PaintEnv = { t: Theme; mono: string; zoom: number }

/** What Herdr's `theme()` and `settings()` say of how the look draws. */
export function paintEnvOf(theme: unknown, settings: Record<string, unknown>): PaintEnv {
  const mono = (theme as { typography?: { mono?: string } }).typography?.mono ?? 'Menlo'

  return { t: theme as Theme, mono, zoom: zoomOf(settings) }
}

/** Works out the page to show, with what draws it. `isShort` is as in `PaneSteps`. */
export function* workOutPage(host: InboxRenderHost, env: PaintEnv, cx: PaneContext, isShort: boolean): PageWork {
  const { t, mono, zoom } = env
  const { steps } = host
  const paneCx = (eventCx: Context) => steps.contextOf(eventCx)
  const inputCx = (eventCx: Context) => steps.inputContextOf(eventCx)
  const now = Date.now()
  const rowSteps = host.scroll?.rowSteps ?? 0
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
  const at = { tab: ui.tab, hasOwnRow: hasOwnRow({ ui, view }) }
  const runRows = isInboxShown && under ? under.list.draw(pages.sessions, under.scope, at, now, isShort) : null
  const runBlocks = runRows?.under ?? null
  yield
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
  const scoped = shownList ? shownList.list.draw(pages.sessions, shownList.scope, at, now, isShort) : null
  yield
  const rows = scoped?.drawn ?? null
  next.pages = pages
  next.typing = pages.typing
  next.on = {
    page,
    view: isInboxShown ? view : null,
    all: list && rows ? { list, rows } : null,
    runs: under && runRows && runBlocks ? { list: under.list, rows: runRows.drawn, ids: runBlocks.ids } : null,
  }
  next.terminal = host.atTerminal.is === 'no-terminal' ? null : host.atTerminal.terminal
  next.runTimes = runBlocks?.times ?? []
  const activeTab = isInboxShown ? ui.tab : 'overview'
  const pageName = page.homeKey ?? pages.top.is
  const shownName = isHelpShown ? 'help' : list ? 'list' : ui.tab
  const tracksOf = `${pageName} ${shownName}`
  const drawnList = list ?? (runRows ? under?.list : null)
  const isFirst = tracksOf !== last.tracksOf || isShort || drawnList?.isOpening === true
  const resized = next.heights.takeResized()
  let isForming = false
  const { place } = pages
  const drawnOn = next.on
  const typing = isHelpShown ? null : rows ? rows.typing : (runRows?.drawn.typing ?? pages.typingOn(page))
  const drawnKeys = { ...drawnOn, isHelpShown, place, typing }
  const listScroll = list || runBlocks ? host.scroll : null
  type Run = (cx: Context, run: (cx: PaneContext) => void) => void
  const takeKeys = (keysCx: PaneContext) => {
    const field = isHelpShown ? null : host.input
    if (field) field.state.focus()
    else host.takeKeys(keysCx)
  }
  const eventsBy = (by: Run): Pick<Paint, 'takeKeys' | 'press' | 'collapse' | 'select' | 'pick' | 'open'> => ({
    takeKeys: on => by(on, takeKeys),
    press: (b, on, isAll) => by(on, c => host.pressButton(drawnOn, b, { isKey: false, isAll: isAll === true }, c)),
    collapse: (id, isCollapsed, on, isAll) =>
      by(on, c => {
        const from = listOf(drawnOn, id)
        if (from) from.list.toggleCollapse(id, c)
        else clickOwnTitle(drawnOn, { id, isCollapsed, isAll: isAll === true }, c)
      }),
    select: (id, on) =>
      by(on, c => {
        const from = listOf(drawnOn, id)
        if (from) from.list.selectRow(id, c)
        else clickOwnTitle(drawnOn, { id, isCollapsed: false, isAll: false }, c)
      }),
    pick: (tab, on) => by(on, c => host.movePage(place, to => to.pick(tab, c), c)),
    open: (key, on, header) => by(on, c => host.movePage(place, to => to.open(key, c, header), c)),
  })
  const paint: Paint = {
    t,
    mono,
    ...eventsBy((on, run) => steps.inRow(on, run)),
    leftKey: pages.stack.leftKey,
    motion: new Map(),
    heights: next.heights,
    isAtOnce: key => isForming || resized.has(key),
    sizeReport: (key, isWidthDrawn, blockId) => {
      next.heights.drawn(key)
      return (size, rowCx) => {
        const { heights } = host.drawn
        // Herdr reports a size once, so a finished page that waits for its draw takes it too.
        const waiting = steps.page?.memory.heights
        const isFirstWidth = isWidthDrawn === true && heights.widthOf(key) === undefined
        const isDrawDue = heights.measure(key, size, zoom, isWidthDrawn, blockId)
        if (waiting !== heights) waiting?.measure(key, size, zoom, isWidthDrawn, blockId)
        // A row that hides its words until their widths are known shows them in the next frame, not after a whole step.
        if (isFirstWidth) rowCx.notify()
        steps.sized(isDrawDue)
      }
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
    selected: null,
    partsOf: null,
    wasLeftOut: () => false,
    idScope: '',
  }
  host.width.windowWidth = window.viewport_size().width
  const takeWidth = onSize(host, 'paneWidth', s => s.width)
  const takeHeight = onSize(host, 'listHeight', s => s.height)
  const rootEl = () =>
    rootScreenEl(t, (size, sizeCx) => {
      host.width.measured(size.width, paneCx(sizeCx))
      takeWidth(size, paneCx(sizeCx))
    })
  const topPaint = (): Paint => ({ ...paint, ...eventsBy((on, run) => run(inputCx(on))) })

  const { bar, otherTerminal } = pages
  const hasTabs = !isHelpShown && page.key !== null && (runBlocks !== null || inbox !== null)
  const cells = hasTabs ? ownTabCells(view, runBlocks, ui) : []
  const topOf = (tabs: PageTop['tabs'], refusal: string | null) => (): PageTop => ({
    bar: barEl(
      {
        bar,
        isHelpShown,
        onBack: on => host.movePage(place, to => to.back(inputCx(on)), inputCx(on)),
        onHelp: on => host.movePage(place, to => to.toggleHelp(inputCx(on)), inputCx(on)),
      },
      topPaint(),
    ),
    tabs,
    otherTerminal:
      otherTerminal !== null && !isHelpShown ? otherTerminalEl(() => host.focusTerminal(otherTerminal), paint) : null,
    banners: bannersOf(inbox?.banners ?? [], refusal),
    note: host.isFieldLost ? FIELD_LOST : (inbox?.trimmedNote ?? null),
  })
  const showed = (shownCx: PaneContext) => {
    host.look.status = status
    if (scoped) list?.drew(scoped)
    if (runRows) under?.list.drew(runRows)
    host.turned(shownCx)
  }

  if (screen?.is === 'message' && runBlocks === null) {
    next.timeLeft = new Map()
    next.tracksOf = ''
    next.blocks = []
    next.lastDraw = { ...NO_DRAW, tab: ui.tab }
    status.drew(null, now)
    const refusal = host.notice.draw(() => false, now)
    const message = next.message.draw(screen.message, paint, key => resized.has(key))
    const top = topOf(next.tabCounts.draw(cells, new Map(), now, true), refusal?.text ?? null)

    return {
      rows: [{ key: 'message', draw: message.draw }],
      memory: next,
      isShort: false,
      pickedAgain: () => null,
      picksAgainAt: () => null,
      shown: shownCx => showed(paneCx(shownCx)),
      screen: ([messageView]) => {
        if (!messageView) throw new Error('no view for the message')
        return messageScreenEl({
          root: rootEl(),
          focus: host.focus,
          top: top(),
          message: messageView,
          paint: topPaint(),
          own: inputCx,
          onKey: (key, keyCx) => host.onKey({ ...drawnKeys, tabs: cells, blocks: [] }, key, keyCx),
        })
      },
      drew: () => {
        next.boxes.drew()
        next.insets.drew(now)
        const wakes = [next.fades.drew(), message.nextAt, refusal?.endsAt ?? null].filter(at => at !== null)

        return wakes.length > 0 ? Math.min(...wakes) : null
      },
    }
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
  yield
  const held = holdLinesAbove(shown, lastAbove, now, isForming, isOwnMove, next.fades)
  yield
  const fetched = yield* next.fetched.drew(isInboxShown ? page.readSession : null, isAnswer, now)
  const moved = yield* moveRows(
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
  yield
  next.linesAbove = heldAsDrawn(held, lastAbove, moved)
  next.tracks = moved.tracks
  next.tracksOf = tracksOf
  paint.motion = moved.motion
  const refusal = host.notice.draw(id => shown.some(b => b.id === id), now)
  const top = topOf(next.tabCounts.draw(cells, moved.motion, now, isFirst), refusal?.text ?? null)
  const read = ui.tab === 'overview' ? page.readSession : null
  const room = moved.nextAt === null ? paint.listRoom : null
  status.drew(inbox ? statusDrawn(page.entry, read, inbox.view, moved.blocks, next.heights, room) : null, now)
  next.timeLeft = timeLeftDraws(moved.blocks, last.timeLeft, now)
  paint.timeLeft = next.timeLeft

  const pagePlace: ListPlace = page.homeKey === null ? 'all' : (host.scroll?.placeOf(page.homeKey, ui.tab) ?? 'all')
  paint.selected = selectedIn(shown)
  next.unseen.look(isHelpShown ? null : (host.scroll?.readAt(pagePlace) ?? null))
  let { near } = next
  if (listScroll) {
    const heightBeforeRead = (host.listHeight ?? window.viewport_size().height) / zoom
    const wrapsAt = `${host.paneWidth} ${zoom}`
    paint.wasLeftOut = leftOutOf(near)
    paint.partsOf = items => {
      const read = listScroll.readAt(pagePlace)
      const height = read.height > 0 ? read.height : heightBeforeRead
      const aim = listScroll.aimIn(pagePlace, paint.selected, rowSteps)
      const listView = { place: pagePlace, y: read.y, height, start: EDGE, end: END_SPACE, aim, wrapsAt }
      const isAgain = near !== next.near
      return near.partsOf(items, listView, moved.tracks, isAgain ? Date.now() : now, isFirst && !isAgain)
    }
  } else next.near.forget()
  const listInput = (listCx: PaneContext) => {
    if (list) return list.sentReplies.useList()
    if (runRows) under?.list.sentReplies.useList()
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew && isInboxShown) page.apply([{ type: 'list-input' }], listCx)
  }

  const listPlace = isHelpShown ? 'help' : pagePlace
  const { revealed } = page
  const startsOver = host.scroll?.startsOver ?? []
  yield
  const spaced = yield* spacedRows(moved.blocks, paint, blockEl)
  const leavesOutRows = isShort && next.near.nextAt !== null
  const isAtRest = () => {
    const ownWakes = [held.nextAt, next.tabCounts.nextAt, next.insets.nextAt, next.reflow.nextAt]
    return (
      !isShort &&
      nextDrawAt(now, moved, ownWakes) === null &&
      next.fades.isAtRest(Date.now(), Object.values(SCROLL_FADES))
    )
  }
  /** Whether the sizes reported since are only of blocks at rest that no page worked out before this one measured. */
  const canTakeSizes = () => {
    const { heights } = next
    const isFormed = !isForming && !heights.wasForming
    return isFormed && !heights.isPageDue && [...heights.newlySized].every(id => !moved.motion.get(id)?.box)
  }
  const heldField = () => {
    const { input } = host
    const isForPage = input !== null && !isHelpShown && input.owner === pages.fieldOwner
    return isForPage && !hasField(moved.blocks, input.rowId) ? input.state : null
  }
  /** The page with `rows`, as `nearRows` picked them. */
  const pageOf = (rows: PageRow[], nearRows: NearView, unseen: UnseenSpace): Page => ({
    rows,
    memory: nearRows === next.near ? next : { ...next, near: nearRows, unseen },
    isShort: leavesOutRows,
    pickedAgain: () => (listScroll && isAtRest() && canTakeSizes() ? pickAgain(nearRows) : null),
    picksAgainAt: () => (leavesOutRows ? null : nearRows.nextAt),
    shown: shownCx => {
      const isPickedAgain = nearRows !== next.near
      const { selected } = paint
      const isRevealed = isInboxShown && revealed?.tab === ui.tab
      const comesInto = isRevealed ? revealed.id : pages.cameFrom(moved.blocks)
      host.scroll?.drew(
        steps.scrollContextOf(shownCx),
        listPlace,
        {
          blocks: moved.blocks,
          rows,
          selected,
          rowSteps,
          isMoving: !isAtRest(),
        },
        isPickedAgain ? null : comesInto,
        isPickedAgain ? [] : startsOver,
      )
      if (isPickedAgain) return
      page.drew(isInboxShown ? revealed : null, paneCx(shownCx))
      showed(paneCx(shownCx))
    },
    screen: rowViews =>
      listScreenEl({
        root: rootEl(),
        focus: host.focus,
        top: top(),
        listPlace,
        rows: rowViews,
        heldField: heldField(),
        paint: topPaint(),
        own: inputCx,
        scrolling: eventCx => steps.scrollContextOf(eventCx),
        scroll: host.scroll,
        onKey: (key, keyCx) => host.onKey({ ...drawnKeys, tabs: cells, blocks: shown }, key, keyCx),
        onListHeight: (size, sizeCx) => takeHeight(size, paneCx(sizeCx)),
        onListUse: listInput,
        onListClick: takeKeys,
      }),
    drew: () => {
      next.boxes.drew()
      next.insets.drew(now)

      return nextDrawAt(now, moved, [
        next.fades.drew(),
        held.nextAt,
        next.tabCounts.nextAt,
        next.insets.nextAt,
        next.reflow.nextAt,
        scoped?.wakeAt ?? null,
        runRows?.wakeAt ?? null,
        refusal?.endsAt ?? null,
      ])
    },
  })
  const pickAgain = function* (last: NearView): PageWork {
    near = copied(last)
    paint.wasLeftOut = leftOutOf(near)
    const picked = near
    const unseen = copied(next.unseen)

    return pageOf(yield* spaced.pickAgain(unseen), picked, unseen)
  }

  return pageOf(spaced.rows, near, next.unseen)
}
