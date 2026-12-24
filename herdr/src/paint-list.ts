import type { ShownTab } from '../../core/view/tabs'
import { div } from 'gpui-kit'
import type { Context, Element, Entity } from 'gpui-kit'
import { ScrollHandle, Scrollbar, v_flex } from 'gpui-base'
import { NEXT_FRAME_MS } from './block-glide'
import type { Block } from './blocks'
import { LIST_PLACES, SessionPlaces, type ListPlace } from './list-places'
import type { NearView } from './near-view'
import type { PaneContext } from './paint-context'
import { scrollFadeEl } from './paint-chrome'
import { EDGE, END_SPACE } from './paint-theme'
import type { Paint } from './paint-theme'
import { ReadGate } from './reads'
import type { HomeKey } from './session-homes'

const LIST_ID = 'inbox-list'

/** Whether rows sit above the list's window and below it, so the fade at that edge shows. */
type ListEdges = { isAbove: boolean; isBelow: boolean }

/** How far a list was scrolled when last read, and the height of its window, which is 0 before its first layout. */
type ListRead = { y: number; height: number }

/** A list's edges before its first read. A fade drawn at an end lies over the list's empty space there, so it cannot be seen. */
const UNREAD_EDGES: ListEdges = { isAbove: true, isBelow: true }

/** How near an end the list still counts as at it. gpui-kit's own test for the end allows 1 px. */
const END_SLACK = 1

function edgesOf(scroll: ScrollHandle): ListEdges {
  const y = scroll.offset().y

  return {
    isAbove: y > END_SLACK,
    isBelow: y + scroll.viewport_size().height < scroll.content_size().height - END_SLACK,
  }
}

const EDGES = 'list edges'
const EDGE_READ_LEASE_MS = 1_000

/** The list's children before its blocks: the space above them. */
const CHILDREN_BEFORE = 1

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

  /**
   * Makes every place's position. gpui-kit asks for a scroll handle to be made in the view's `init`. `near` gives the
   * blocks the last finished draw showed.
   */
  constructor(private readonly near: () => NearView) {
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
   * the controller moved to since the last finished draw, or null. A move within the list leaves the list where it is.
   */
  drew(
    cx: ReadClock,
    place: ListPlace,
    blocks: readonly Block[],
    revealed: string | null,
    startedOver: readonly ListPlace[],
  ): void {
    for (const over of startedOver) {
      this.lastReads.set(over, this.readAt(over))
      this.handles.get(over)?.scroll_to_item(0)
      this.startingOver.delete(over)
    }
    this.land(place, blocks, place === this.shown ? null : revealed)
    this.watch(cx, place)
  }

  /**
   * Brings block `opened`, which the person opened from another tab, into view with what is under it, or its top when
   * they are taller than the window. gpui-kit scrolls the least it can and takes one request a draw. So the first asks
   * for the child after the last one to show, and the next draw asks for the child before the block. The two outer
   * children take the edge fades.
   */
  private land(place: ListPlace, blocks: readonly Block[], opened: string | null): void {
    const id = opened ?? (this.landing?.place === place ? this.landing.id : null)
    const at = id === null ? -1 : blocks.findIndex(b => b.id === id)
    if (at >= 0) {
      const block = opened !== null ? lastUnder(blocks, at) + 1 : at - 1
      this.handles.get(place)?.scroll_to_item(CHILDREN_BEFORE + block)
    }
    this.landing = opened !== null && at >= 0 ? { place, id: opened } : null
  }

  /** The place of `tab` of the session `homeKey` names. */
  placeOf(homeKey: HomeKey, tab: ShownTab): ListPlace {
    const { place, taken } = this.sessions.of(homeKey, tab)
    for (const other of taken) this.startOver(other)
    return place
  }

  /** Scrolls every tab of a session to its top. */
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

    return { isMoved, isDue: isEdgeChanged || this.landing !== null || this.near().isShortAt(place, y, height) }
  }
}

type ListParts = {
  p: Paint
  scroll: ListScroll | null
  place: ListPlace
  rows: Entity[]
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
 * drags the scroll bar the list gets no pointer moves, so the window's are read.
 */
export function listEl({ p, scroll, place, rows, own, scrolling, onHeight, onUse, onClick }: ListParts): Element {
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
        .on_size_change((size, cx) => onHeight(size, cx))
        .on_scroll_wheel((_e, cx) => used(cx))
        .on_mouse_move((_e, cx) => used(cx))
        .on_click((_e, cx) => onClick(own(cx)))
        .on_window_mouse_move((e, cx) => {
          if (e.pressed_button === 'left') moved(cx, false)
        })
        .child(div().flex_none().h(EDGE))
        .children([...rows, div().flex_none().h(END_SPACE)]),
    )
    .child(scrollFadeEl(edgePaint, 'top', edges.isAbove))
    .child(scrollFadeEl(edgePaint, 'bottom', edges.isBelow))
    .child(Scrollbar.vertical(LIST_ID).absolute().inset_0())
}
