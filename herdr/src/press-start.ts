import { START_BY_MS, type PressSender } from './out'
import type { PressQueue, UnstartedEnd } from './press-queue'

type SentPress = { queue: PressQueue | undefined; sender: PressSender; uiPressId: number; rowId: string }

type Timed<C> = { timer: { after(ms: number, fn: (cx: C) => void): unknown } }

/**
 * A press on its way to its session's queue and out of it. Herdr can stop the call or the task that sends it at any
 * point, with no error. A press that did not start to go out within `START_BY_MS` ends as not sent, and a task that runs
 * after that sends nothing. `checked` runs at that time for every press, with how it ended.
 */
export class PressStart<C> {
  private isTaken = false
  private isEnded = false

  constructor(press: SentPress, cx: Timed<C>, checked: (cx: C, end: UnstartedEnd) => void) {
    const { queue, sender, uiPressId, rowId } = press
    const newestBefore = queue?.newestOn(rowId)
    const check = (later: C) => {
      this.isEnded = !this.isTaken
      const { isTaken } = this
      const endHere = isTaken ? 'went-out' : 'not-sent'
      checked(later, queue ? queue.endUnstarted({ sender, uiPressId, rowId, isTaken, newestBefore }) : endHere)
    }
    try {
      cx.timer.after(START_BY_MS, check)
    } catch {
      // Herdr refuses a timer once too many calls wait. It refuses the task that sends the press too, and that shows why.
    }
  }

  /** Notes that the press is in the queue, or was refused with its reason shown. */
  readonly taken = (): void => {
    this.isTaken = true
  }

  /** Whether the press ended before its task could hand it to the queue. */
  get isOver(): boolean {
    return this.isEnded
  }
}
