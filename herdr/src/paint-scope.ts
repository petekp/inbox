import type { Context, Element, FocusHandle } from 'gpui-kit'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import { selectedIn, type Block, type Button } from './blocks'
import { takesSizes } from './box-heights'
import { NO_DRAW, drawOf, fieldHints, hasField, isAnswerDraw } from './controller'
import { helpBlocks } from './draw-help'
import { messagePageBlocks } from './draw-coordinator'
import { bannerBlocks } from './draw-scoped-tree'
import type { TabCell } from './draw'
import { copied, type DrawMemory } from './draw-memory'
import { fittedScreen } from './fetched'
import type { Followed } from './follow'
import { NO_LINES_ABOVE, holdLinesAbove } from './held-line'
import { heldAsDrawn } from './held-drawn'
import type { ListPlace } from './list-places'
import { leftOutOf } from './near-view'
import { moveRows } from './motion'
import { pageEvents } from './paint-events'
import { tabRowsOf, type DrawnOn } from './page-rows'
import { ownTabCells } from './page-tabs'
import { barEl } from './paint-bar'
import { SCROLL_FADES } from './paint-chrome'
import { listPageEls, messagePageEls, paneEl, rootScreenEl, type PageTop, type TypedKey } from './paint-screen'
import { isSameBox, nextPageMemory, setOffSlide, slidingPage, takeListHeight } from './paint-slide'
import type { ListScroll } from './paint-list'
import { blockEl } from './paint-blocks'
import type { PaneContext } from './paint-context'
import { ALL_FORM } from './all-form'
import type { OpenField } from './paint-field'
import { spacedRows } from './paint-space'
import type { PaintEnv } from './paint-env'
import { CARD_EDGE, EDGE, END_SPACE, onSize, paneFit } from './paint-theme'
import type { Paint } from './paint-theme'
import { FIELD_LOST, bannersOf, terminalNotes } from './pane-notes'
import type { PanePages } from './pane-pages'
import type { PaneSteps } from './paint-steps'
import type { PaneSight } from './pane-sight'
import type { PaneWidth } from './pane-width'
import type { ReducedMotion } from './reduced-motion'
import type { RefusalNotice } from './refusal-notice'
import { helpVersionOf } from './screen'
import { pagesAt, slideEndsAt } from './slide'
import { statusDrawn } from './status-look'
import type { Page, PageRow, PageWork } from './paint-page'
import { LIST_INPUT_STEP_MS } from './view-inputs'
import type { LookReports } from './look-reports'
import { timeLeftDraws } from './time-left'
import type { UsedTabs } from './used-tabs'
import { nextDrawAt } from './wake'

/** What the pane gives each step that works out its page. */
type InboxRenderHost = {
  /** The pages for this draw to show. */
  nextPages(): PanePages
  /** What runs on the terminal the look follows. */
  atTerminal: Followed
  paneWidth: number
  width: PaneWidth
  input: Pick<OpenField, 'rowId' | 'owner' | 'state'> | null
  readonly drawn: DrawMemory
  focus: FocusHandle | null
  movedAt: number
  notice: RefusalNotice
  steps: PaneSteps
  sight: PaneSight
  look: LookReports
  usedTabs: UsedTabs
  reducedMotion: ReducedMotion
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
  const { under } = pages
  const shownList = isHelpShown ? null : pages.shown
  const list = shownList?.list ?? null
  const hasRuns = under?.hasRuns === true
  const view = page.viewCache.drawn(now, cx)
  const at = tabRowsOf(page, view, hasRuns, under?.list.drawn.nextByTab ?? {}, host.usedTabs, now)
  const drawsOthers = isInboxShown && (hasRuns || at.nextUse !== 'none')
  const sight = isInboxShown
    ? host.sight.pageBegins(now, drawsOthers ? 'list' : page.key, page.comingRead !== null || (drawsOthers && isShort))
    : host.sight.pageBegins(now, list ? 'list' : null, isShort)
  const last = host.drawn
  const next = nextPageMemory(host, pages, isShort, now)
  const status = copied(host.look.status)
  next.heights.startDraw()
  const runRows =
    drawsOthers && under ? under.list.draw(pages.sessions, under.scope, at, now, isShort, sight.isSortedAfresh) : null
  const runBlocks = runRows?.under ?? null
  const nextRows = runRows?.next ?? null
  const hasOthersRows = runBlocks !== null || (nextRows !== null && nextRows.blocks.length > 0)
  yield
  const look = {
    page,
    followed: pages.followed,
    under: runBlocks,
    next: nextRows,
    isCursorElsewhere: runRows !== null && runRows.selectedKey !== null,
    paneWidth: host.paneWidth,
    listHeight: next.listHeight,
  }
  const fitted = isInboxShown ? fittedScreen(look, ui, view, now, zoom) : null
  const isOnCards = list !== null && pages.top.is === 'all' && ALL_FORM.shown === 'cards'
  const fit = fitted?.fit ?? paneFit(look, zoom, false, isOnCards ? CARD_EDGE : EDGE)
  const screen = fitted?.screen ?? null
  const inbox = screen?.is === 'inbox' ? screen : null
  const scoped = shownList
    ? shownList.list.draw(pages.sessions, shownList.scope, at, now, isShort, sight.isSortedAfresh)
    : null
  yield
  const rows = scoped?.drawn ?? null
  next.pages = pages
  next.typing = pages.typing
  next.on = {
    page,
    view: isInboxShown ? view : null,
    all: list && rows ? { list, rows } : null,
    runs:
      under && runRows && (runBlocks || nextRows)
        ? { list: under.list, rows: runRows.drawn, ids: new Set([...(runBlocks?.ids ?? []), ...(nextRows?.ids ?? [])]) }
        : null,
  }
  next.terminal = host.atTerminal.is === 'no-terminal' ? null : host.atTerminal.terminal
  next.runTimes = [...(runBlocks?.times ?? []), ...(nextRows?.times ?? [])]
  const activeTab = isInboxShown ? ui.tab : 'overview'
  const pageName = page.homeKey ?? pages.top.is
  const shownName = isHelpShown ? 'help' : list ? 'list' : ui.tab
  const tracksOf = `${pageName} ${shownName}`
  const isNewPage = tracksOf !== last.tracksOf || isShort
  const isFirst = isNewPage || sight.isAtRest || list?.isOpening === true
  const resized = next.heights.takeResized()
  let isForming = false
  const { place } = pages
  const drawnOn = next.on
  const typing = isHelpShown ? null : rows ? rows.typing : (runRows?.drawn.typing ?? pages.typingOn(page))
  const drawnKeys = { ...drawnOn, isHelpShown, place, typing }
  const listScroll = list || runBlocks ? host.scroll : null
  const takeKeys = (keysCx: PaneContext) => {
    const field = isHelpShown ? null : host.input
    if (field) field.state.focus()
    else host.takeKeys(keysCx)
  }
  const eventsBy = (by: Parameters<typeof pageEvents>[4]) => pageEvents(host, drawnOn, place, takeKeys, by)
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
        const isOnTop = isSameBox(host.drawn, next)
        const { heights } = isOnTop ? host.drawn : next
        // Herdr reports a size once, so a finished page that waits for its draw takes it too.
        const waiting = steps.page && isSameBox(steps.page.memory, next) ? steps.page.memory.heights : heights
        const isFirstWidth = isWidthDrawn === true && heights.widthOf(key) === undefined
        const isDrawDue = heights.measure(key, size, zoom, isWidthDrawn, blockId)
        if (waiting !== heights) waiting.measure(key, size, zoom, isWidthDrawn, blockId)
        // A row that hides its words until their widths are known shows them in the next frame, not after a whole step.
        if (isFirstWidth) rowCx.notify()
        if (isOnTop) steps.sized(isDrawDue)
      }
    },
    now,
    drawnAt: Date.now,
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
  const rootEl = () =>
    rootScreenEl(t, (size, sizeCx) => {
      host.width.measured(size.width, paneCx(sizeCx))
      takeWidth(size, paneCx(sizeCx))
    })
  const topPaint = (): Paint => ({ ...paint, ...eventsBy((on, run) => run(inputCx(on))) })

  const { bar, otherTerminal } = pages
  const hasTabs = !isHelpShown && page.key !== null && (hasOthersRows || inbox !== null)
  const cells = hasTabs ? ownTabCells(view, runBlocks, ui) : []
  const topOf = (tabs: PageTop['tabs'], refusal: string | null) => (): PageTop => ({
    bar: barEl(
      {
        bar,
        isHelpShown,
        onBack: on => host.movePage(place, to => to.back(inputCx(on)), inputCx(on)),
        onHelp: on => host.movePage(place, to => to.toggleHelp(inputCx(on)), inputCx(on)),
        onGo: otherTerminal !== null && !isHelpShown ? () => host.focusTerminal(otherTerminal) : null,
      },
      topPaint(),
    ),
    tabs,
    banners: bannersOf(inbox?.banners ?? [], refusal),
    note: host.isFieldLost ? FIELD_LOST : (inbox?.trimmedNote ?? null),
  })
  const showed = (shownCx: Context) => {
    host.look.status = status
    if (scoped) list?.drew(scoped)
    if (runRows) under?.list.drew(runRows)
    host.turned(steps.personContextOf(shownCx))
    sight.shown()
    setOffSlide(next, shownCx)
  }
  const pane = (blocks: Block[]) => ({
    t,
    width: () => host.paneWidth / zoom,
    pane: (pageEls: Element[]) => {
      const onKey = (key: TypedKey, keyCx: PaneContext) => host.onKey({ ...drawnKeys, tabs: cells, blocks }, key, keyCx)
      return paneEl({ root: rootEl(), focus: host.focus, own: inputCx, onKey }, pageEls)
    },
  })

  if (screen?.is === 'message' && !hasOthersRows) {
    next.timeLeft = new Map()
    next.tracksOf = ''
    next.blocks = []
    next.lastDraw = { ...NO_DRAW, tab: ui.tab }
    status.drew(null, now)
    const refusal = host.notice.draw(() => false, now)
    const message = next.message.draw(screen.message, paint, key => resized.has(key))
    const top = topOf(next.tabCounts.draw(cells, new Map(), now, true), refusal?.text ?? null)

    return {
      ...slidingPage({
        ...pane([]),
        memory: next,
        rows: [{ key: 'message', draw: message.draw }],
        els: views => messagePageEls({ top: top(), paint: topPaint(), message: views }),
      }),
      isShort: false,
      pickedAgain: () => null,
      heldUntil: () => null,
      picksAgainAt: () => slideEndsAt(next.slide),
      shown: showed,
      drew: () => {
        next.boxes.drew()
        next.insets.drew(now)
        const wakes = [next.fades.drew(), message.nextAt, refusal?.endsAt ?? null].filter(at => at !== null)

        return wakes.length > 0 ? Math.min(...wakes) : null
      },
    }
  }
  next.message.forget()
  const shown = isHelpShown
    ? helpBlocks(helpVersionOf(page.readSession))
    : scoped
      ? [
          ...(pages.top.is === 'all' ? terminalNotes(host.atTerminal) : []),
          ...bannerBlocks(scoped.banners),
          ...scoped.blocks,
        ]
      : screen?.is === 'message'
        ? messagePageBlocks(screen.message, runBlocks, nextRows?.blocks ?? [], ui.tab)
        : (inbox?.blocks ?? [])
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
  const { revealed } = page
  /** The block to scroll into view as the page comes on screen, or null. */
  const comesInto = () => (isInboxShown && revealed?.tab === ui.tab ? revealed.id : pages.cameFrom(moved.blocks))
  next.unseen.look(isHelpShown ? null : (host.scroll?.readAt(pagePlace) ?? null))
  let { near } = next
  let isOnlyInView = isNewPage
  if (listScroll) {
    const heightBeforeRead = (next.listHeight ?? window.viewport_size().height) / zoom
    const wrapsAt = `${host.paneWidth} ${zoom}`
    paint.wasLeftOut = leftOutOf(near)
    paint.partsOf = items => {
      const read = listScroll.readAt(pagePlace)
      const height = read.height > 0 ? read.height : heightBeforeRead
      const aim = listScroll.aimIn(pagePlace, paint.selected, rowSteps) ?? (isNewPage ? comesInto() : null)
      const listView = { place: pagePlace, y: read.y, height, start: EDGE, end: END_SPACE, aim, wrapsAt }
      const isAgain = near !== next.near
      return near.partsOf(items, listView, moved.tracks, isAgain ? Date.now() : now, isOnlyInView)
    }
  } else next.near.forget()
  const listInput = (listCx: PaneContext) => {
    steps.acted()
    if (list) return list.useList()
    if (runRows) under?.list.useList()
    const isNew = Date.now() - (page.ui.listInput?.last ?? 0) >= LIST_INPUT_STEP_MS
    if (isNew && isInboxShown) page.apply([{ type: 'list-input' }], listCx)
  }

  const listPlace = isHelpShown ? 'help' : pagePlace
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
  // Only a page worked out anew centres text in the list's height.
  const isCentred = moved.blocks.some(b => b.kind === 'empty' && !b.isAtTop)
  const heldUntil = ({ slide }: DrawMemory) => {
    const canWait = isForming && !isCentred && !next.heights.isPageDue && isAtRest()
    return canWait ? slideEndsAt(pagesAt(slide, Date.now())) : null
  }
  const hasMoreInView = (memory: DrawMemory) => {
    const read = listScroll?.readAt(pagePlace)
    return next.heights.newlySized.size > 0 || (!!read && memory.near.isShortAt(pagePlace, read.y, read.height))
  }
  const canTakeSizes = () => !isForming && !next.heights.wasForming && takesSizes(moved.motion, next.heights)
  const heldField = () => {
    const { input } = host
    const isForPage = input !== null && !isHelpShown && input.owner === pages.fieldOwner
    return isForPage && !hasField(moved.blocks, input.rowId) ? input.state : null
  }
  /** The page with `rows`, as the near view of `memory` picked them. */
  const pageOf = (rows: PageRow[], memory: DrawMemory): Page => ({
    ...slidingPage({
      ...pane(shown),
      memory,
      rows,
      els: (rowViews, isLeaving) =>
        listPageEls({
          top: top(),
          listPlace,
          rows: rowViews,
          isLeaving,
          heldField: isLeaving ? null : heldField(),
          paint: topPaint(),
          own: inputCx,
          scrolling: eventCx => steps.scrollContextOf(eventCx),
          scroll: host.scroll,
          onListHeight: (size, sizeCx) => takeListHeight(host, memory, size.height, paneCx(sizeCx)),
          onListUse: listInput,
          onListClick: takeKeys,
        }),
    }),
    isShort: leavesOutRows || (isShort && sight.isNextAtRest),
    pickedAgain: () => {
      const isHeld = heldUntil(memory) !== null
      const canPick = isHeld ? hasMoreInView(memory) : listScroll && isAtRest() && canTakeSizes()
      return canPick ? pickAgain(memory, isHeld) : null
    },
    heldUntil: () => heldUntil(memory),
    // Each draw holds up the frames of a slide, so rows are picked again only once it ends.
    picksAgainAt: () => slideEndsAt(memory.slide) ?? (leavesOutRows ? null : memory.near.nextAt),
    shown: shownCx => {
      const isPickedAgain = memory !== next
      const { selected } = paint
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
        isPickedAgain ? null : comesInto(),
        isPickedAgain ? [] : startsOver,
      )
      if (isPickedAgain) return
      page.drew(isInboxShown ? revealed : null, paneCx(shownCx))
      if (nextRows?.isTabUsed) host.usedTabs.note(nextRows.tab, paneCx(shownCx))
      showed(shownCx)
    },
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
  const pickAgain = function* (last: DrawMemory, isHeld: boolean): PageWork {
    near = copied(last.near)
    isOnlyInView = isHeld && near.isScrolledTo(listScroll?.readAt(pagePlace).y ?? 0)
    paint.wasLeftOut = leftOutOf(near)
    const memory = { ...next, near, unseen: copied(next.unseen), slide: pagesAt(last.slide, Date.now()) }

    return pageOf(yield* spaced.pickAgain(memory.unseen), memory)
  }

  return pageOf(spaced.rows, next)
}
