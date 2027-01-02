import { buttonSpan, isSpanShown, type Arrival, type ArrivalStart } from './arrival'
import { ButtonPlaces } from './button-places'
import type { ListPlace } from './list-places'

type Span = { top: number; bottom: number }

type Window = { y: number; height: number }

/** What a page's step says of the row it opens. */
type Opening = {
  place: ListPlace
  /** The row the page shows as open, or null. */
  selected: string | null
  /** The row that was open until this page, when the page went on from it, or null. */
  answeredId: string | null
  movedAt: number
  isAtOnce: boolean
}

/**
 * The open row's way to its place in the window, from the draw that opens it. A row the look opened then holds still while
 * what is above it changes, until the person scrolls or moves.
 */
export class Arrivals {
  readonly places = new ButtonPlaces()
  /** The arrival the last finished draw showed. One a key asked for goes once it rests. */
  private shown: Arrival | null = null
  private asked: { rowId: string; buttonId: string } | null = null
  private pressed: { rowId: string; at: number } | null = null
  private scrolledAt = 0
  private turn = 0

  /** The place in the list of button `buttonId` of the open row `rowId`, whose own place is `span`. */
  spanOf(rowId: string, buttonId: string, span: Span | undefined): Span | null {
    return span === undefined ? null : buttonSpan(rowId, span.bottom, buttonId, this.places)
  }

  /** Whether that button shows in `window`, or null while its place is not known. */
  isShown(rowId: string, buttonId: string, span: Span | undefined, window: Window): boolean | null {
    const button = this.spanOf(rowId, buttonId, span)

    return button && isSpanShown(button, window)
  }

  /** Notes how far down `window` the middle of the button the person pressed is, for the next row's to come up there. */
  notePress(rowId: string, buttonId: string, span: Span | undefined, { y }: Window): void {
    const button = this.spanOf(rowId, buttonId, span)
    this.pressed = button && { rowId, at: (button.top + button.bottom) / 2 - y }
  }

  /** Has the next page bring a button of the open row into view. */
  ask(rowId: string, buttonId: string): void {
    this.stop()
    this.asked = { rowId, buttonId }
  }

  /** Leaves the list where the person scrolls it, also once an answer they sent before this opens the next row. */
  scrolled(): void {
    this.scrolledAt = Date.now()
    this.stop()
  }

  /** Leaves the list where it is. */
  stop(): void {
    this.turn += 1
    this.shown = null
    this.asked = null
  }

  /** The arrival a page's step draws: one that starts with it, the one under way, or null. */
  next({ place, selected, answeredId, movedAt, isAtOnce }: Opening): ArrivalStart | Arrival | null {
    if (selected === null) return null
    const start = { place, id: selected, turn: this.turn, movedAt, isAtOnce }
    if (answeredId !== null && answeredId !== selected) {
      const hasScrolledSince = this.scrolledAt > movedAt
      if (hasScrolledSince) return null
      const pressedAt = this.pressed?.rowId === answeredId ? this.pressed.at : null

      return { ...start, cause: { is: 'opened', answeredId, pressedAt } }
    }
    if (this.asked?.rowId === selected) return { ...start, cause: { is: 'button', buttonId: this.asked.buttonId } }
    const { shown } = this
    const isSame = shown?.id === selected && shown.place === place && shown.movedAt === movedAt

    return isSame ? shown : null
  }

  /** Whether `arrival` still holds: the person has not scrolled or moved since the step that worked it out. */
  isHeld<A extends ArrivalStart>(arrival: A | null): arrival is A {
    return arrival !== null && arrival.turn === this.turn
  }

  /** Notes what a finished draw showed. */
  drew(arrival: Arrival | null, isMoving: boolean): void {
    if (arrival !== null && !this.isHeld(arrival)) return
    this.asked = arrival === null ? this.asked : null
    const isOpened = arrival?.cause.is !== 'button'
    this.shown =
      arrival !== null && (isOpened || isMoving || arrival.to === null) ? { ...arrival, isDrawn: true } : null
  }
}
