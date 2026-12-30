import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import { START_BY_MS, type PressSender } from './out'
import type { PressQueue } from './press-queue'
import type { PressKind } from '../../types'

/** How a press ended that had `START_BY_MS` to start. The later press of one `made-again` shows its own end. */
export type UnstartedEnd = 'went-out' | 'not-sent' | 'made-again'

type SentPress = {
  queue: PressQueue | undefined
  sender: PressSender
  uiPressId: number
  press: RowPress | PrPress
  /** Its button's kind, or null for a press that no plan action makes. */
  kind: PressKind | null
}

/** A press that may not have started: whether its `send` finished, and what the queue's `newestLike` gave before it. */
export type LatePress = Omit<SentPress, 'queue'> & { isTaken: boolean; newestBefore: string | undefined }

type Timed<C> = { timer: { after(ms: number, fn: (cx: C) => void): unknown } }

/**
 * A press on its way to its session's queue and out of it. Herdr can stop the call or the task that sends it at any
 * point, with no error. A press that did not start to go out within `START_BY_MS` ends as not sent, and a task that runs
 * after that sends nothing. `checked` runs at that time for every press, with how it ended. `sent` is null for opens
 * the look runs itself, which go to no queue.
 */
export class PressStart<C> {
  private isTaken = false
  private isEnded = false

  constructor(sent: SentPress | null, cx: Timed<C>, checked: (cx: C, end: UnstartedEnd) => void) {
    const queue = sent?.queue
    const newestBefore = sent?.queue?.newestLike(sent.press)
    const check = (later: C) => {
      this.isEnded = !this.isTaken
      const { isTaken } = this
      const endHere = isTaken ? 'went-out' : 'not-sent'
      checked(later, sent && queue ? queue.endUnstarted({ ...sent, isTaken, newestBefore }) : endHere)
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
