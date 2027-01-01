import type { SessionKey } from '../../core/domain/session-tree'
import type { RowPress } from '../../core/domain/presses'
import { isPrPress, pressRowId, type PrPress } from '../../core/view/pr-press'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { PressedRow, PressedRows } from '../../core/view/still-page'
import type { StillPage } from './still-all'

/** How long a list waits for the first read of every session before it goes on without the rest. */
const FIRST_READS_MS = 3_000

/** The presses after which a row goes on waiting for the person. */
const STAYS: ReadonlySet<string> = new Set<(RowPress | PrPress)['action']>([
  'explain',
  'show-explanation',
  'compare',
  'discuss',
  'step',
  'previews',
  'open-point',
  'open-result',
  'pr-open',
  'thread-open',
  'log',
])

/** What a draw of All needs to hold still. */
export type StillInputs = {
  still: StillPage | null
  pressedRows: PressedRows
  /** The new row the person asked for, or null. */
  placing: string | null
  /** Until when a list waits for the first reads: All with its first draw, the list of projects with holding its order. Null once it does not. */
  firstReadsUntil: number | null
}

export const NO_STILL: StillInputs = { still: null, pressedRows: new Map(), placing: null, firstReadsUntil: null }

/** What keeps All still between two times the person comes to it: the page they look at, and the rows they pressed. */
export class StillList {
  private still: StillPage | null = null
  private pressed: PressedRows = new Map()
  private placing: string | null = null
  private firstReadsUntil: number | null = null

  /** What All draws from. It waits only before its first page, whose order `shownOrder` holds. */
  inputs(shownOrder: ShownOrder, unread: readonly SessionKey[], now: number): StillInputs {
    const { still, pressed: pressedRows, placing } = this
    return { still, pressedRows, placing, firstReadsUntil: this.waitsUntil(shownOrder.length > 0, unread, now) }
  }

  /** Until when the list waits for the `unread` sessions, or null once it `isHeld` or lacks none. */
  waitsUntil(isHeld: boolean, unread: readonly SessionKey[], now: number): number | null {
    if (isHeld || unread.length === 0) return null
    this.firstReadsUntil ??= now + FIRST_READS_MS

    return this.firstReadsUntil
  }

  /** Notes that the person acted on row `id`, so the page shows what becomes of it. */
  acted(id: string, then: 'closes' | 'stays' = 'closes'): void {
    this.pressed = new Map([...this.pressed, [id, { then }]])
  }

  /** Notes a press that goes out for a row of session `key`. */
  pressedOn(key: SessionKey, press: RowPress | PrPress): void {
    const row = isPrPress(press) && 'ref' in press ? `pr:${press.ref}` : pressRowId(press)
    this.acted(`scoped:${key}/${row}`, STAYS.has(press.action) ? 'stays' : 'closes')
  }

  /** Has the next draw put the new rows in their places, for the person to go to row `id`. */
  place(id: string): void {
    this.placing = id
  }

  /** Lets go of the page, so the next draw arranges it. */
  forget(): void {
    this.still = null
  }

  /**
   * Keeps what a finished draw of `was` showed, `still`, and what it made of the presses it had, `pressed`. A press
   * made since it was worked out waits for the next.
   */
  drew(was: StillInputs, still: StillPage | null, pressed: PressedRows | undefined): void {
    this.still = still
    if (this.placing === was.placing) this.placing = null
    if (pressed === undefined) return
    const isLater = ([id, press]: [string, PressedRow]) => press !== was.pressedRows.get(id)
    this.pressed = new Map([...pressed, ...[...this.pressed].filter(isLater)])
  }
}
