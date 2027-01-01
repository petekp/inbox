import { listEdges, type ListEdges } from '../../core/view/scroll-fades'
import type { ShownTab } from '../../core/view/tabs'
import { div } from 'gpui-kit'
import type { Context, Element, Entity } from 'gpui-kit'
import { ScrollHandle, Scrollbar, v_flex } from 'gpui-base'
import type { Arrival } from './arrival'
import { Arrivals } from './arrivals'
import { NEXT_FRAME_MS } from './block-glide'
import type { Block, Button } from './blocks'
import { LIST_PLACES, SessionPlaces, type ListPlace, type PageList } from './list-places'
import type { DrawMemory } from './draw-memory'
import type { PaneContext } from './paint-context'
import { scrollFadeEl } from './paint-chrome'
import { newRowsEls } from './paint-new-rows'
import type { PageRow } from './paint-page'
import { EDGE, END_SPACE } from './paint-theme'
import type { Paint } from './paint-theme'
import { ReadGate } from './reads'
import { isMark } from './paint-row-mark'
import { isUndo } from './row-lock'
import type { HomeKey } from './session-homes'
import type { NewRowsButton } from './still-all'

const LIST_ID = 'inbox-list'

/** The room at the list's right edge that a press on its scroll bar falls in. gpui-kit does not say how wide the bar is. */
const BAR_LANE = 16

/** How far a list was scrolled when last read, and the height of its window, which is 0 before its first layout. */
type ListRead = { y: number; height: number }

/** A list's edges before its first read. A fade drawn at an end lies over the list's empty space there, so it cannot be seen. */
const UNREAD_EDGES: ListEdges = { isAbove: true, isBelow: true }

const edgesOf = (scroll: ScrollHandle): ListEdges =>
  listEdges(scroll.offset().y, scroll.viewport_size().height, scroll.content_size().height)

const EDGES = 'list edges'
const EDGE_READ_LEASE_MS = 1_000

/** The list's children before its blocks: the space above them. */
const CHILDREN_BEFORE = 1

/** The index of the list's child `isIt` finds among its rows, or null. */
function childOf(rows: readonly PageRow[], isIt: (row: PageRow) => boolean): number | null {
  const at = rows.findIndex(isIt)

  return at < 0 ? null : CHILDREN_BEFORE + at
}

/** What a finished draw shows of a list. */
type DrawnList = {
  blocks: readonly Block[]
  /** The rows it drew as the list's children, in order. */
  rows: readonly PageRow[]
  /** The block it shows as selected, or null. */
  selected: string | null
  /** `ListScroll.rowSteps` as the draw was worked out. */
  rowSteps: number
  isMoving: boolean
  /** The open row's way to its place, or null when it rests. */
  arrival: Arrival | null
  /** The button for the rows that wait to come onto All, or null. */
  newRows: NewRowsButton | null
}

/**
 * The row `j` or `k` moved to, by its mark's place in the list, or the block the person asked for. The list asks for it in each frame while the rows
 * around it move, for `framesLeft` frames, and in each draw until one shows it measured with every row at rest.
 */
type Followed = { place: ListPlace; id: string; child: number; framesLeft: number }

/** The most frames the list asks for a row after one draw. A longer move brings another draw, which starts them again. */
const FOLLOW_FRAMES = Math.ceil(1_000 / NEXT_FRAME_MS)

/** The index of the last block drawn under the one at `at`: a PR's last row, or the block itself. */
function lastUnder(blocks: readonly Block[], at: number): number {
  if (blocks[at]?.kind !== 'pr') return at
  const next = blocks.findIndex((b, i) => i > at && b.kind !== 'heading' && b.kind !== 'row')

  return (next < 0 ? blocks.length : next) - 1
}

/** The part of a context that reads the list later and draws again. */
type ReadClock = { spawn(body: (cx: ReadClock) => unknown): unknown; sleep(ms?: number): Promise<void>; notify(): void }

/**
 * Where each list is scrolled: All, Help, and each tab of the sessions shown lately, so a page or a tab the person goes
 * back to is where they left it. A tab opens at its top the first time it shows, after a move the look made to it, and
 * when the person opens its session again. Help opens at its top each time. It also keeps each place's edges as last
 * read, which the edge fades show.
 */
export class ListScroll {
  private readonly handles: ReadonlyMap<ListPlace, ScrollHandle>
  private readonly edges = new Map<ListPlace, ListEdges>()
  private readonly lastReads = new Map<ListPlace, ListRead>()
  private readonly sessions = new SessionPlaces()
  /** The places to scroll to their tops when they next draw. */
  private readonly startingOver = new Set<ListPlace>()
  private shown: ListPlace | null = null
  /** The block whose top a finished draw is to bring into view, once the draw before it brought in the end of what is under it. */
  private landing: { place: ListPlace; id: string } | null = null
  private readonly reads = new ReadGate(EDGE_READ_LEASE_MS)
  readonly arrivals = new Arrivals()
  /**
   * How many times a key, or a reply field as it opened or its text changed, asked for the selected row, and how many of
   * them a finished draw has shown.
   */
  rowSteps = 0
  private shownSteps = 0
  private followed: Followed | null = null
  /** The block the person asked for in place of the selected row, until it is in view, or null. */
  private wanted: string | null = null
  /** The last button for new rows a finished draw showed, and the side of the window its rows go to. */
  lastNewRows: NewRowsButton | null = null
  private newRowsSide: ReturnType<ListScroll['sideOf']> = 'in'

  /**
   * Makes every place's position. gpui-kit asks for a scroll handle to be made in the view's `init`. `memory` gives what
   * the last finished draw showed. `scrolled` runs as the person scrolls.
   */
  constructor(
    private readonly memory: () => Pick<DrawMemory, 'near' | 'unseen'>,
    private readonly scrolled: () => void,
  ) {
    this.handles = new Map(LIST_PLACES.map(place => [place, ScrollHandle.new()]))
  }

  of(place: ListPlace): ScrollHandle | null {
    return this.handles.get(place) ?? null
  }

  /** Scrolls `place` to its top when it next draws. The list's first child is the space above the rows, at its top. */
  startOver(place: ListPlace): void {
    this.startingOver.add(place)
  }

  /** The places asked for since the last finished draw, for the next one to scroll to their tops. */
  get startsOver(): ListPlace[] {
    return [...this.startingOver]
  }

  /**
   * Scrolls `startedOver`, the places asked for before the draw was worked out, to their tops, and reads `place`, the
   * list a finished draw shows. A scroll moves the list on screen, so it waits for the draw that shows its place. `revealed` is the block
   * the controller moved to since the last finished draw, or null. Within the list, only an ask for the selected row scrolls it.
   */
  drew(
    cx: ReadClock,
    place: ListPlace,
    list: DrawnList,
    revealed: string | null,
    startedOver: readonly ListPlace[],
  ): void {
    for (const over of startedOver) {
      this.lastReads.set(over, this.readAt(over))
      this.handles.get(over)?.scroll_to_item(0)
      this.startingOver.delete(over)
    }
    this.landAt(place, list, place === this.shown ? null : revealed)
    this.follow(place, list)
    this.lastNewRows = list.newRows ?? this.lastNewRows
    this.newRowsSide = this.sideOf(this.lastNewRows?.afterId ?? null)
    this.watch(cx, place)
  }

  /** Has the next draw worked out from here on bring the selected row into view. */
  showSelected(): void {
    this.rowSteps += 1
    this.landing = null
    this.wanted = null
    this.arrivals.stop()
  }

  /** Has the next draw worked out from here on bring button `buttonId` of the open row into view. */
  showButton(rowId: string, buttonId: string): void {
    this.stopFollowing()
    this.arrivals.ask(rowId, buttonId)
  }

  /** Notes where a button of the open row is in the window, as the person presses it. On All, Undo shows its row. */
  pressed(button: Button, isOnAll: boolean): void {
    const { id } = button
    const rowId = this.arrivals.places.rowOf(id)
    if (rowId !== null) this.arrivals.notePress(rowId, id, this.memory().unseen.spanOf(rowId), this.windowNow())
    if (isOnAll && isUndo(button)) this.showSelected()
  }

  /** Has the next draw worked out from here on bring block `id` into view, which that draw can be the first to have. */
  showBlock(id: string): void {
    this.showSelected()
    this.wanted = id
  }

  /** The side of the shown list's window that block `id` is on, or 'in' for one the last draw did not place. */
  sideOf(id: string | null): 'above' | 'in' | 'below' {
    return id === null || this.shown === null ? 'in' : this.memory().unseen.sideOf(id, this.readAt(this.shown))
  }

  /** Leaves the list where the person scrolls it. */
  stopFollowing(): void {
    this.shownSteps = this.rowSteps
    this.followed = null
    this.landing = null
    this.wanted = null
    this.arrivals.stop()
    this.scrolled()
  }

  /** The block a draw of `place` worked out after `rowSteps` brings into view, of the one it shows as selected, or null. */
  aimIn(place: ListPlace, selected: string | null, rowSteps: number): string | null {
    const isAsked = place === this.shown && rowSteps > this.shownSteps
    const sought = this.wanted ?? selected
    const isFollowed = this.followed?.place === place && this.followed.id === sought

    return isAsked || isFollowed ? sought : null
  }

  private follow(place: ListPlace, { rows, selected, rowSteps, isMoving, arrival }: DrawnList): void {
    const isArriving = this.arrivals.isHeld(arrival)
    this.arrivals.drew(arrival, isMoving)
    const id = isArriving ? arrival.id : this.aimIn(place, selected, rowSteps)
    const isSought = (row: PageRow) => row.blockId === id
    const child = id === null || id === selected ? childOf(rows, isMark) : childOf(rows, isSought)
    const isMeasured = rows.find(isMark)?.isMeasured ?? false
    this.shownSteps = Math.max(this.shownSteps, rowSteps)
    this.followed = null
    if (id === null || child === null) return
    const framesLeft = isMoving ? FOLLOW_FRAMES : 0
    if (isMoving || !isMeasured) this.followed = { place, id, child, framesLeft }
    else this.wanted = null
    this.handles.get(place)?.scroll_to_item(child)
  }

  /** Asks again for the row the list follows as boxes spring. A timer can miss frames. */
  holdFollowed(): void {
    if (this.followed?.place === this.shown) this.handles.get(this.followed.place)?.scroll_to_item(this.followed.child)
  }

  /** Asks again for the row the list follows, and gives whether it still does in the next frame. */
  private keepUp(): boolean {
    const { followed } = this
    if (followed === null || followed.place !== this.shown || followed.framesLeft === 0) return false
    this.followed = { ...followed, framesLeft: followed.framesLeft - 1 }
    this.holdFollowed()

    return true
  }

  /**
   * Whether the shown list's window has a line of block `id` in it. It has one of the row the list follows, wherever the
   * rows around it move. A list with no layout yet has no window to miss it.
   */
  isInView(id: string): boolean {
    if (this.followed?.id === id && this.followed.place === this.shown) return true
    const window = this.windowNow()

    return window.height === 0 || this.memory().unseen.isInWindow(id, window)
  }

  /** Whether button `buttonId` of row `rowId` is in that window, or a line of its row while the button's place is not known. */
  isButtonInView(rowId: string, buttonId: string): boolean {
    const window = this.windowNow()
    if (window.height === 0) return true
    const span = this.memory().unseen.spanOf(rowId)

    return this.arrivals.isShown(rowId, buttonId, span, window) ?? this.isInView(rowId)
  }

  /** How far down the shown list is scrolled and how tall its window is, which is 0 before its first layout. */
  private windowNow(): ListRead {
    const handle = this.shown === null ? undefined : this.handles.get(this.shown)

    return { y: handle?.offset().y ?? 0, height: handle?.viewport_size().height ?? 0 }
  }

  /**
   * Brings block `opened`, which the person opened from another tab, into view with what is under it, or its top when
   * they are taller than the window. gpui-kit scrolls the least it can and takes one request a draw. So the first asks
   * for the child after the last one to show, and the next draw asks for the child before the block. The two outer
   * children take the edge fades.
   */
  private landAt(place: ListPlace, { blocks, rows }: Pick<DrawnList, 'blocks' | 'rows'>, opened: string | null): void {
    const id = opened ?? (this.landing?.place === place ? this.landing.id : null)
    const at = id === null ? -1 : blocks.findIndex(b => b.id === id)
    const target = opened === null ? id : blocks[lastUnder(blocks, at)]?.id
    const child = at < 0 ? null : childOf(rows, row => row.blockId === target)
    if (child !== null) this.handles.get(place)?.scroll_to_item(opened === null ? child - 1 : child + 1)
    this.landing = opened !== null && at >= 0 ? { place, id: opened } : null
  }

  /** Asks for the top of the block whose end the draw before asked for, as the same page draws again. */
  land(cx: ReadClock, place: ListPlace, list: Pick<DrawnList, 'blocks' | 'rows'>): void {
    if (this.landing?.place !== place) return
    this.landAt(place, list, null)
    this.watch(cx, place)
  }

  /** The place of `list` of the session `homeKey` names. */
  placeOf(homeKey: HomeKey, list: PageList): ListPlace {
    const { place, taken } = this.sessions.of(homeKey, list)
    for (const other of taken) this.startOver(other)
    return place
  }

  /** Scrolls `tab` of a session to its top. */
  startTabOver(homeKey: HomeKey, tab: ShownTab): void {
    this.startOver(this.placeOf(homeKey, tab))
  }

  /** Scrolls every list of a session to its top. */
  startSessionOver(homeKey: HomeKey): void {
    for (const place of this.sessions.allOf(homeKey)) this.startOver(place)
  }

  /** The edges `place` had when last read. */
  edgesAt(place: ListPlace): ListEdges {
    return this.edges.get(place) ?? UNREAD_EDGES
  }

  /** Where `place` was when last read, or its top when it is to start there. */
  readAt(place: ListPlace): ListRead {
    const read = this.lastReads.get(place) ?? { y: 0, height: 0 }
    return this.startingOver.has(place) ? { ...read, y: 0 } : read
  }

  /** How far down `place` was scrolled at the last layout. Read it in a task or an event, after layout. */
  scrolledY(place: ListPlace): number {
    return this.handles.get(place)?.offset().y ?? 0
  }

  /** How far down the Status of the session `homeKey` names was scrolled, or 0 for a page with no session. */
  statusY(homeKey: HomeKey | null): number {
    return homeKey === null ? 0 : this.scrolledY(this.placeOf(homeKey, 'overview'))
  }

  /**
   * Reads the shown list a frame from now, once its layout has run, and draws again only when `read` asks for it. A
   * read already waiting stands for this one, so a scroll reads at most once a frame. `place` names the list a draw shows.
   * A read Herdr refuses to start or to wait for is skipped, and the next draw or scroll reads.
   */
  watch(cx: ReadClock, place: ListPlace | null = this.shown): void {
    this.shown = place
    const lease = this.reads.ask(EDGES, false, Date.now())
    if (lease === null) return
    try {
      cx.spawn(async cx => {
        try {
          await cx.sleep(NEXT_FRAME_MS)
        } finally {
          this.reads.release(lease)
        }
        if (this.read().isDue) cx.notify()
        if (this.keepUp()) this.watch(cx)
      })
    } catch {
      this.reads.release(lease)
    }
  }

  /**
   * Reads where the shown list is. `isMoved` says it scrolled since its last read. `isDue` says it needs a draw: an edge
   * changed, it is near blocks the last draw left out, or a block still has to be brought into view.
   */
  read(): { isMoved: boolean; isDue: boolean } {
    const place = this.shown
    const handle = place === null ? undefined : this.handles.get(place)
    if (place === null || handle === undefined) return { isMoved: false, isDue: false }
    const was = this.edgesAt(place)
    const now = edgesOf(handle)
    this.edges.set(place, now)
    const y = handle.offset().y
    const { height } = handle.viewport_size()
    const isMoved = this.readAt(place).y !== y
    this.lastReads.set(place, { y, height })
    const isEdgeChanged = was.isAbove !== now.isAbove || was.isBelow !== now.isBelow
    const isArrowTurned = this.sideOf(this.lastNewRows?.afterId ?? null) !== this.newRowsSide

    return {
      isMoved,
      isDue: isEdgeChanged || isArrowTurned || this.landing !== null || this.memory().near.isShortAt(place, y, height),
    }
  }
}

type ListParts = {
  p: Paint
  scroll: ListScroll | null
  place: ListPlace
  rows: Entity[]
  newRows: NewRowsButton | null
  /** Whether the page is leaving, so nothing the person does acts on its list. */
  isLeaving: boolean
  /** The pane's own context for what the person does on the list. */
  own: (cx: Context) => PaneContext
  /** The pane's own context for what follows a scroll. */
  scrolling: (cx: Context) => PaneContext
  onHeight: (size: { width: number; height: number }, cx: Context) => void
  /** What a wheel or a pointer move over the list runs. */
  onUse: (cx: PaneContext) => void
  onClick: (cx: PaneContext) => void
}

/**
 * The list in the pane's room under the tabs and banners, with its fades and its scroll bar. Each fade shows while rows
 * sit past its edge. A finished draw, a wheel or a pointer move over the list reads the list again. While the person
 * drags the scroll bar the list gets no pointer moves, so the window's are read. The bar takes a press on it from the
 * list, so an element with no room in the list's corner, which every press falls outside of, tells the scroll one came.
 */
export function listEl(parts: ListParts): Element {
  const { p, scroll, place, rows, isLeaving, own, scrolling, onHeight, onUse, onClick } = parts
  const handle = scroll?.of(place) ?? null
  const edges = scroll?.edgesAt(place) ?? UNREAD_EDGES
  const edgePaint = { ...p, now: Date.now() }
  /** Draws at once when a move needs it, then reads again once the list has moved. */
  const moved = (eventCx: Context, isWatchedStill: boolean) => {
    const cx = scrolling(eventCx)
    const read = scroll?.read()
    if (read?.isDue) cx.notify()
    if (read?.isMoved || isWatchedStill) scroll?.watch(cx)
  }
  const used = (cx: Context) => {
    if (isLeaving) return
    moved(cx, true)
    onUse(own(cx))
  }

  return div()
    .flex_1()
    .min_h(0)
    .relative()
    .child(
      v_flex()
        .id(LIST_ID)
        .when(handle !== null, e => (handle ? e.track_scroll(handle) : e))
        .absolute()
        .inset_0()
        .overflow_y_scroll()
        .on_size_change(onHeight)
        .on_scroll_wheel((_e, cx) => {
          scroll?.stopFollowing()
          used(cx)
        })
        .on_mouse_move((_e, cx) => used(cx))
        .on_click((_e, cx) => onClick(own(cx)))
        .on_window_mouse_move((e, cx) => {
          if (e.pressed_button === 'left' && !isLeaving) moved(cx, false)
        })
        .child(div().flex_none().h(EDGE))
        .children([...rows, div().flex_none().h(END_SPACE)]),
    )
    .child(scrollFadeEl(edgePaint, 'top', edges.isAbove))
    .child(scrollFadeEl(edgePaint, 'bottom', edges.isBelow))
    .child(Scrollbar.vertical(LIST_ID).absolute().inset_0())
    .children(newRowsEls(edgePaint, scroll, parts.newRows, isLeaving))
    .child(
      div()
        .absolute()
        .top(0)
        .right(0)
        .size(0)
        .on_mouse_down_out(({ local_position: at }) => {
          const height = handle?.viewport_size().height ?? 0
          const isOnBar = at !== undefined && at.x >= -BAR_LANE && at.x <= 0 && at.y >= 0 && at.y <= height
          if (isOnBar && !isLeaving) scroll?.stopFollowing()
        }),
    )
}
