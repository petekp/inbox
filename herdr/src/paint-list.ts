import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { ScrollHandle, Scrollbar, v_flex } from 'gpui-base'
import { NEXT_FRAME_MS } from './block-glide'
import type { LookTab } from './draw'
import { LIST_PLACES, SessionPlaces, type ListPlace } from './list-places'
import { scrollFadeEl } from './paint-chrome'
import { EDGE, END_SPACE } from './paint-theme'
import type { Paint } from './paint-theme'
import { ReadGate } from './reads'
import type { HomeKey } from './session-homes'

const LIST_ID = 'inbox-list'

/** Whether rows sit above the list's window and below it, so the fade at that edge shows. */
type ListEdges = { isAbove: boolean; isBelow: boolean }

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
  private readonly sessions = new SessionPlaces()
  /** The places to scroll to their tops when they next draw. */
  private readonly startingOver = new Set<ListPlace>()
  private shown: ListPlace | null = null
  private readonly reads = new ReadGate(EDGE_READ_LEASE_MS)

  /** Makes every place's position. gpui-kit asks for a scroll handle to be made in the view's `init`. */
  constructor() {
    this.handles = new Map(LIST_PLACES.map(place => [place, ScrollHandle.new()]))
  }

  of(place: ListPlace): ScrollHandle | null {
    return this.handles.get(place) ?? null
  }

  /** Scrolls `place` to its top when it next draws. The list's first child is the space above the rows, at its top. */
  startOver(place: ListPlace): void {
    this.startingOver.add(place)
  }

  /**
   * Scrolls the places asked for since the last finished draw to their tops, and reads the edges of `place`, the list
   * a finished draw shows. A scroll moves the list on screen, so it waits for the draw that shows its place.
   */
  drew(cx: ReadClock, place: ListPlace): void {
    for (const over of this.startingOver) this.handles.get(over)?.scroll_to_item(0)
    this.startingOver.clear()
    this.watch(cx, place)
  }

  /** The place of `tab` of the session `homeKey` names. */
  placeOf(homeKey: HomeKey, tab: LookTab): ListPlace {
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

  /** How far down `place` was scrolled at the last layout. Read it in a task or an event, after layout. */
  scrolledY(place: ListPlace): number {
    return this.handles.get(place)?.offset().y ?? 0
  }

  /**
   * Reads the shown list's edges a frame from now, once its layout has run, and draws again only when one changed. A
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
        if (this.readEdges()) cx.notify()
      })
    } catch {
      this.reads.release(lease)
    }
  }

  /** Reads the shown list's edges, and gives whether they changed since its last read. */
  private readEdges(): boolean {
    const place = this.shown
    const handle = place === null ? undefined : this.handles.get(place)
    if (place === null || handle === undefined) return false
    const was = this.edgesAt(place)
    const now = edgesOf(handle)
    this.edges.set(place, now)

    return was.isAbove !== now.isAbove || was.isBelow !== now.isBelow
  }
}

type ListParts = {
  p: Paint
  scroll: ListScroll | null
  place: ListPlace
  rows: Element[]
  onHeight: (size: { width: number; height: number }, cx: Context) => void
  /** What a wheel or a pointer move over the list runs. */
  onUse: (cx: Context) => void
  onClick: (cx: Context) => void
}

/**
 * The list in the pane's room under the tabs and banners, with its fades and its scroll bar. Each fade shows while rows
 * sit past its edge. A finished draw, a wheel or a pointer move over the list reads the edges again.
 */
export function listEl({ p, scroll, place, rows, onHeight, onUse, onClick }: ListParts): Element {
  const handle = scroll?.of(place) ?? null
  const edges = scroll?.edgesAt(place) ?? UNREAD_EDGES
  const used = (cx: Context) => {
    scroll?.watch(cx)
    onUse(cx)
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
        .on_scroll_wheel((_e, cx) => used(cx))
        .on_mouse_move((_e, cx) => used(cx))
        .on_click((_e, cx) => onClick(cx))
        .child(div().flex_none().h(EDGE))
        .children([...rows, div().flex_none().h(END_SPACE)]),
    )
    .child(scrollFadeEl(p, 'top', edges.isAbove))
    .child(scrollFadeEl(p, 'bottom', edges.isBelow))
    .child(Scrollbar.vertical(LIST_ID).absolute().inset_0())
}
