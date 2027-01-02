import { aimArrival, beginArrival, type Arrival, type ArrivalStart, type ArrivalView } from './arrival'
import type { ListPlace } from './list-places'
import type { MovedRows } from './motion'
import { wholeParts, type ListItem, type ListPart, type NearView } from './near-view'
import type { ListScroll } from './paint-list'
import { EDGE, END_SPACE } from './paint-theme'
import type { UnseenSpace } from './unseen-space'

/** The list one page's step draws, and how it scrolls. */
type PickedList = {
  scroll: ListScroll
  place: ListPlace
  /** The window's height to count on before the list's first layout. */
  heightBeforeRead: number
  /** The block the draw scrolls into view, or null. */
  aim: () => string | null
  wrapsAt: string
  moved: MovedRows
  /** What the last finished draw showed. */
  lastUnseen: Pick<UnseenSpace, 'spanOf'>
  now: number
}

/**
 * Chooses the parts of a list one page draws (`NearView`), for where the list is scrolled, or will be once the row that
 * opened has come to its place. A list with no near view draws every part. A page that picks its rows again keeps the
 * arrival it began.
 */
export class ListParts {
  arrival: Arrival | null = null

  constructor(
    private readonly list: PickedList,
    private near: NearView | null,
    private isOnlyInView: boolean,
    private start: ArrivalStart | Arrival | null,
  ) {}

  /** Picks the parts again through `near`. */
  again(near: NearView, isOnlyInView: boolean): void {
    this.near = near
    this.isOnlyInView = isOnlyInView
    this.list.now = Date.now()
  }

  of(items: readonly ListItem[]): { parts: ListPart[]; arrival: Arrival | null } {
    const { scroll, place, heightBeforeRead, aim, wrapsAt, moved, lastUnseen, now } = this.list
    const { y, height: readHeight } = scroll.readAt(place)
    const height = readHeight > 0 ? readHeight : heightBeforeRead
    const isGoing = (id: string) => {
      const m = moved.motion.get(id)
      return m?.state === 'leaving' && m.box === 'shut'
    }
    const { places } = scroll.arrivals
    this.arrive({
      items,
      isGoing,
      window: { y, height },
      places,
      isHeightHeld: id => moved.motion.get(id)?.isHeightHeld ?? false,
      lastSpan: id => lastUnseen.spanOf(id),
      now,
    })
    const { arrival } = this
    if (this.near === null) return { parts: wholeParts(items), arrival }
    const view = { place, y, height, start: EDGE, end: END_SPACE, aim: arrival ? null : aim(), wrapsAt }
    const restsAt = arrival?.y ?? null

    return { parts: this.near.partsOf(items, { ...view, restsAt }, moved.tracks, now, this.isOnlyInView), arrival }
  }

  private arrive(view: ArrivalView): void {
    if (!this.list.scroll.arrivals.isHeld(this.start)) {
      this.arrival = null
      return
    }
    const begun = 'from' in this.start ? this.start : beginArrival(this.start, view)
    this.arrival = begun && aimArrival(begun, view)
    this.start = this.arrival
  }
}
