import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { NEXT_FRAME_MS } from './block-glide'
import type { Block, Button, RowBlock } from './blocks'
import type { ButtonPlaces } from './button-places'
import type { ListPlace } from './list-places'
import type { ListItem } from './near-view'
import { EDGE, END_SPACE } from './paint-theme'

/**
 * Why the list moves to the open row by itself: the look opened it after `answeredId`, or a key asked for a button that
 * is out of view. One that is 'held' has arrived, and stays where the person's own scroll left it. `pressedAt` is how far
 * down the window the middle of the last pressed button was, or null when that is not known.
 */
type ArrivalCause =
  { is: 'opened'; answeredId: string; pressedAt: number | null } | { is: 'button'; buttonId: string } | { is: 'held' }

/**
 * The open row on its way to its place in the list's window. The list slides by the place of its `anchorId`, the higher
 * of the open row and the row just answered, since nothing above that one moves. Once the slide ends the anchor is the
 * open row, which then holds still while lines above it close. `from` and `to` are how far down the window the anchor's
 * top is as the slide starts and once it ends. `to` is null until the open row has measured and the answered row starts
 * to shrink.
 */
export type Arrival = {
  place: ListPlace
  id: string
  cause: ArrivalCause
  anchorId: string
  from: number
  to: number | null
  /** When `to` last changed. */
  aimedAt: number
  /** `ListScroll.turn` and the pane's `movedAt` as it began. Another value of either ends it. */
  turn: number
  movedAt: number
  /** Whether the list goes there with no slide, as when the person asked macOS to reduce motion. */
  isAtOnce: boolean
  /** Whether its mark slides from `from` to `to`. From farther than a window away the list goes at once, past rows left out. */
  isSliding: boolean
  /** When it began, which names its mark. */
  begunAt: number
  /** Whether the list scrolls down to get there. */
  isDown: boolean
  /** Whether a finished draw showed it. A slide starts no sooner, since a spring starts at the first place it is given. */
  isDrawn: boolean
  /** How tall the window is, how far down the list is scrolled once the row rests, and how far down the window it is. */
  height: number
  y: number
  restsAt: number
  /** Whether its slide has ended. The open row then keeps its height in the window as the lines around it change. */
  hasArrived: boolean
}

type Span = { top: number; bottom: number }

type Placed = Span & { block: Block; isSettled: boolean }

/** Where each of `items` comes to rest in the list, and where the list ends. */
function placesAtRest(items: readonly ListItem[], isGoing: (id: string) => boolean) {
  let y = EDGE
  const placed = items.map(({ block, above, height = 0, isSettled }): Placed => {
    const top = y + above
    y = isGoing(block.id) ? y : top + height
    return { block, top, bottom: y, isSettled: isSettled && height > 0 }
  })

  return { placed, end: y + END_SPACE }
}

/** The button that gives a row's main answer: the recommended one, else the first, else the first that acts. */
const mainButton = ({ buttons }: RowBlock): Button | undefined =>
  buttons.find(b => b.unmarkedLabel !== undefined) ?? buttons.find(b => b.isOption) ?? buttons[0]

/** Whether a press of the row's main button goes out at once, with no Cancel, so it must not come up under the pointer. */
const isPrMerge = (b: Button | undefined): boolean => b?.does.is === 'press' && b.does.press.action.startsWith('pr-')

/** Where button `id` of the row `rowId` that ends at `bottom` is in the list, or null while it has not measured. */
export function buttonSpan(rowId: string, bottom: number, id: string, places: ButtonPlaces): Span | null {
  const fromEnd = places.of(rowId, id)

  return fromEnd && { top: bottom - fromEnd.top, bottom: bottom - fromEnd.bottom }
}

/** How far a list may rest from where it was sent: the pixel `arrivalMark` is short of the window, and rounding. */
const MISS = 1.5

/** Whether a list scrolled to `y` is where it was sent, `sentTo`. */
export const isNear = (sentTo: number, y: number): boolean => Math.abs(sentTo - y) <= MISS

/** Whether `span` shows between the edge fades of a window scrolled to `y`, or as much of it from its top as fits there. */
export function isSpanShown({ top, bottom }: Span, { y, height }: { y: number; height: number }): boolean {
  const from = y + EDGE
  const to = Math.max(from, y + height - END_SPACE)

  return top >= from - MISS && Math.min(bottom, top + to - from) <= to + MISS
}

/**
 * How far down the list may be scrolled. Each thing to show narrows it to where that thing is in view, in order of need,
 * and one that no longer fits changes nothing.
 */
class ScrollRange {
  constructor(
    private from: number,
    private to: number,
    private readonly height: number,
  ) {}

  /** Keeps `span` between the edge fades where it fits. One taller than the window shows from its top. */
  show({ top, bottom }: Span): void {
    const highest = top - EDGE
    const lowest = Math.min(highest, bottom + END_SPACE - this.height)
    const from = Math.max(this.from, lowest)
    const to = Math.min(this.to, highest)
    if (from <= to) Object.assign(this, { from, to })
  }

  /** Goes as near to a top at `top` as what is in view already lets it. */
  goNear(top: number): void {
    this.to = Math.max(this.from, Math.min(this.to, top - EDGE))
  }

  at(y: number): number {
    return Math.min(this.to, Math.max(this.from, y))
  }
}

/**
 * How far down the list is scrolled once the row at `at` rests, or null while it has not measured. A row the look opened
 * shows its main button, then its title and its project's name, then the line just answered, and only then puts the
 * button where the last press was. A button a key asked for comes into view with the least scroll, and the whole row where
 * it fits. A row that has arrived stays at `heldAt`, unless that puts its button out of view and the person did not.
 */
function restingY(
  cause: ArrivalCause,
  { placed, end }: PlacesAtRest,
  at: number,
  window: { y: number; height: number },
  places: ButtonPlaces,
  heldAt: number | null,
): number | null {
  const row = placed[at]
  if (row?.block.kind !== 'row') return null
  const main = mainButton(row.block)
  const buttonId = cause.is === 'button' ? cause.buttonId : main?.id
  const placedButton = buttonId === undefined ? null : buttonSpan(row.block.id, row.bottom, buttonId, places)
  const button = placedButton ?? (row.isSettled ? row : null)
  if (button === null) return null
  const range = new ScrollRange(0, Math.max(0, end - window.height), window.height)
  if (cause.is !== 'held') range.show(button)
  if (heldAt !== null) return range.at(row.top - heldAt)
  if (cause.is === 'button') {
    range.show(row)
    return range.at(window.y)
  }
  if (cause.is === 'held') return range.at(window.y)
  range.goNear(row.top)
  const project = placed.slice(0, at).findLast(({ block }) => block.kind === 'project')
  if (project) range.show({ top: project.top, bottom: button.bottom })
  const answered = placed.find(({ block }) => block.id === cause.answeredId)
  if (answered) range.show(answered)
  const middle = (button.top + button.bottom) / 2
  const isAtPress = cause.pressedAt !== null && !isPrMerge(main)

  return range.at(isAtPress ? middle - (cause.pressedAt ?? 0) : window.y)
}

export type ArrivalStart = Pick<Arrival, 'place' | 'id' | 'cause' | 'turn' | 'movedAt' | 'isAtOnce'>

/** What a draw finds the row's place from. */
export type ArrivalView = {
  items: readonly ListItem[]
  isGoing: (id: string) => boolean
  window: { y: number; height: number }
  places: ButtonPlaces
  /** Whether a row that closes still keeps its open height, so the rows under it have not begun to move. */
  isHeightHeld: (id: string) => boolean
  /** Where the last draw had a block come to rest. */
  lastSpan: (id: string) => Span | undefined
  now: number
}

type PlacesAtRest = ReturnType<typeof placesAtRest>

/** The higher of the open row at `at` and the row answered before it. */
function higherOf({ placed }: PlacesAtRest, at: number, cause: ArrivalCause): Placed | undefined {
  const answeredAt = cause.is === 'opened' ? placed.findIndex(({ block }) => block.id === cause.answeredId) : -1

  return placed[answeredAt < 0 ? at : Math.min(at, answeredAt)]
}

/**
 * The arrival `start` names, as it begins: the list stays where it is until the row has measured. The rows above the
 * anchor are still as tall as the last draw had them, so it is as far down as the nearest of those puts it. A row held
 * where the person scrolled it to has arrived already, and one they scrolled out of view is not held.
 */
export function beginArrival(start: ArrivalStart, view: ArrivalView): Arrival | null {
  const { window, lastSpan } = view
  const rows = placesAtRest(view.items, view.isGoing)
  const { placed } = rows
  const at = placed.findIndex(({ block }) => block.id === start.id)
  const row = placed[at]
  const anchor = higherOf(rows, at, start.cause)
  if (row === undefined || anchor === undefined || window.height === 0) return null
  const hasArrived = start.cause.is === 'held'
  const was = lastSpan(start.id)
  const wasInView = was !== undefined && was.bottom > window.y && was.top < window.y + window.height
  if (hasArrived && !wasInView) return null
  const above = placed.slice(0, placed.indexOf(anchor)).findLast(({ block }) => lastSpan(block.id) !== undefined)
  const shift = above ? (lastSpan(above.block.id)?.bottom ?? above.bottom) - above.bottom : 0
  const from = anchor.top + shift - window.y
  const y = Math.max(0, anchor.top - from)

  return {
    ...start,
    begunAt: view.now,
    anchorId: anchor.block.id,
    isDown: false,
    isDrawn: false,
    isSliding: false,
    from,
    to: null,
    aimedAt: view.now,
    height: window.height,
    y,
    restsAt: row.top - y,
    hasArrived,
  }
}

/** `last` with the open row as its anchor. The mark keeps the slide it has, so nothing on screen moves. */
function anchoredOnRow(last: Arrival, row: Placed, resting: number | null): Arrival {
  if (last.to === null) return { ...last, anchorId: last.id, from: row.top - last.y }
  const to = row.top - (resting ?? last.y)

  return { ...last, anchorId: last.id, from: to + last.from - last.to, to }
}

/** `before` with its row's place worked out from what has measured since. */
export function aimArrival(before: Arrival, view: ArrivalView): Arrival | null {
  const rows = placesAtRest(view.items, view.isGoing)
  const at = rows.placed.findIndex(({ block }) => block.id === before.id)
  const row = rows.placed[at]
  if (row === undefined) return null
  const hasArrived = before.hasArrived || (before.to !== null && view.now >= before.aimedAt + HEIGHT_SETTLE_MS)
  const resting = restingY(before.cause, rows, at, view.window, view.places, hasArrived ? before.restsAt : null)
  const changesAnchor = hasArrived && before.anchorId !== before.id
  const held = changesAnchor ? undefined : rows.placed.find(({ block }) => block.id === before.anchorId)
  const last = held ? before : anchoredOnRow(before, row, resting)
  const anchor = held ?? row
  const isAnsweredHeld = last.to === null && last.cause.is === 'opened' && view.isHeightHeld(last.cause.answeredId)
  const waits = !last.isAtOnce && (!last.isDrawn || isAnsweredHeld)
  const to = resting === null || waits ? last.to : anchor.top - resting
  const isMovedOn = to !== last.to
  const moved = to === null || last.to === null ? null : to - last.to
  const isResized = hasArrived && view.window.height !== before.height
  const goesAtOnce = moved !== null && (isResized || Math.abs(moved) > view.window.height)
  const isFirstAim = last.to === null && to !== null
  const y = resting ?? Math.max(0, anchor.top - (last.to ?? last.from))

  return {
    ...last,
    from: goesAtOnce ? last.from + moved : last.from,
    to,
    isSliding: isFirstAim ? !last.isAtOnce && Math.abs(to - last.from) <= view.window.height : last.isSliding,
    isDown: resting !== null && !isNear(resting, view.window.y) ? resting > view.window.y : last.isDown,
    aimedAt: isMovedOn ? view.now : last.aimedAt,
    height: view.window.height,
    y,
    restsAt: row.top - y,
    hasArrived,
  }
}

/** When the list needs its next draw for `arrival`: for its slide to start, or once the row rests. */
export const arrivesAt = (arrival: Arrival | null, now: number): number | null => {
  if (arrival === null || arrival.cause.is === 'held') return null
  if (!arrival.isDrawn && !arrival.isAtOnce) return now + NEXT_FRAME_MS
  const at = arrival.aimedAt + HEIGHT_SETTLE_MS

  return at > now ? at : null
}
