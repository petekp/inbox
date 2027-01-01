import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { NEXT_FRAME_MS } from './block-glide'
import type { Block, Button, RowBlock } from './blocks'
import type { ButtonPlaces } from './button-places'
import type { ListPlace } from './list-places'
import type { ListItem } from './near-view'
import { EDGE, END_SPACE } from './paint-theme'

/**
 * Why the list moves to the open row by itself: the look opened it after `answeredId`, or a key asked for a button that
 * is out of view. `pressedAt` is how far down the window the middle of the last pressed button was, or null when that is
 * not known.
 */
type ArrivalCause = { is: 'opened'; answeredId: string; pressedAt: number | null } | { is: 'button'; buttonId: string }

/**
 * The open row on its way to its place in the list's window. `from` and `to` are how far down the window its top is as
 * the move starts and once it rests. `to` is null until the row has measured and the
 * answered row starts to shrink, so the list slides as that row's space shuts and turns back nowhere.
 */
export type Arrival = {
  place: ListPlace
  id: string
  cause: ArrivalCause
  from: number
  to: number | null
  /** When `to` last changed. */
  aimedAt: number
  /** `ListScroll.turn` and the pane's `movedAt` as it began. Another value of either ends it. */
  turn: number
  movedAt: number
  /** Whether the list goes there with no slide, as when the person asked macOS to reduce motion. */
  isAtOnce: boolean
  /** When it began, which names its mark. */
  begunAt: number
  /** Whether the list scrolls down to get there. */
  isDown: boolean
  /** Whether a finished draw showed it. A slide starts no sooner, since a spring starts at the first place it is given. */
  isDrawn: boolean
  /** How tall the window is, and how far down the list is scrolled once the row rests. */
  height: number
  y: number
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
 * it fits.
 */
function restingY(
  cause: ArrivalCause,
  { placed, end }: ReturnType<typeof placesAtRest>,
  at: number,
  window: { y: number; height: number },
  places: ButtonPlaces,
): number | null {
  const row = placed[at]
  if (row?.block.kind !== 'row') return null
  const main = mainButton(row.block)
  const buttonId = cause.is === 'button' ? cause.buttonId : main?.id
  const placedButton = buttonId === undefined ? null : buttonSpan(row.block.id, row.bottom, buttonId, places)
  const button = placedButton ?? (row.isSettled ? row : null)
  if (button === null) return null
  const range = new ScrollRange(0, Math.max(0, end - window.height), window.height)
  range.show(button)
  if (cause.is === 'button') {
    range.show(row)
    return range.at(window.y)
  }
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

/**
 * The arrival `start` names, as it begins: the row stays where it is on screen until it has measured. The rows above it
 * are still as tall as the last draw had them, so it is as far down as the nearest of those puts it.
 */
export function beginArrival(start: ArrivalStart, view: ArrivalView): Arrival | null {
  const { window, lastSpan } = view
  const { placed } = placesAtRest(view.items, view.isGoing)
  const at = placed.findIndex(({ block }) => block.id === start.id)
  const row = placed[at]
  if (row === undefined || window.height === 0) return null
  const above = placed.slice(0, at).findLast(({ block }) => lastSpan(block.id) !== undefined)
  const shift = above ? (lastSpan(above.block.id)?.bottom ?? above.bottom) - above.bottom : 0
  const from = row.top + shift - window.y

  return {
    ...start,
    begunAt: view.now,
    isDown: false,
    isDrawn: false,
    from,
    to: null,
    aimedAt: view.now,
    height: window.height,
    y: Math.max(0, row.top - from),
  }
}

/** `last` with its row's place worked out from what has measured since. */
export function aimArrival(last: Arrival, view: ArrivalView): Arrival | null {
  const rows = placesAtRest(view.items, view.isGoing)
  const at = rows.placed.findIndex(({ block }) => block.id === last.id)
  const row = rows.placed[at]
  if (row === undefined) return null
  const resting = restingY(last.cause, rows, at, view.window, view.places)
  const isAnsweredHeld = last.to === null && last.cause.is === 'opened' && view.isHeightHeld(last.cause.answeredId)
  const waits = !last.isAtOnce && (!last.isDrawn || isAnsweredHeld)
  const to = resting === null || waits ? last.to : row.top - resting
  const isMovedOn = to !== last.to

  return {
    ...last,
    to,
    isDown: resting !== null && Math.abs(resting - view.window.y) > MISS ? resting > view.window.y : last.isDown,
    aimedAt: isMovedOn ? view.now : last.aimedAt,
    height: view.window.height,
    y: resting ?? Math.max(0, row.top - (last.to ?? last.from)),
  }
}

/** Whether the list slides to where the row rests. From farther than a window away it goes at once, past rows left out. */
export const isSliding = ({ from, to, height, isAtOnce }: Arrival): boolean =>
  to !== null && !isAtOnce && Math.abs(to - from) <= height

/** When the list needs its next draw for `arrival`: for its slide to start, or once the row rests. */
export const arrivesAt = (arrival: Arrival | null, now: number): number | null => {
  if (arrival === null) return null
  if (!arrival.isDrawn && !arrival.isAtOnce) return now + NEXT_FRAME_MS
  const at = arrival.aimedAt + HEIGHT_SETTLE_MS

  return at > now ? at : null
}
