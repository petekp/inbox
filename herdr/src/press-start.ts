import { START_BY_MS, type PressSender } from './out'
import type { PressQueue } from './press-queue'

type SentPress = { queue: PressQueue | undefined; sender: PressSender; uiPressId: number; rowId: string }

type Timed<C> = { timer: { after(ms: number, fn: (cx: C) => void): unknown } }

/**
 * A press on its way to its session's queue and out of it. Herdr can stop the call or the task that sends it at any
 * point, with no error. A press that did not start to go out within `START_BY_MS` ends as not sent, and `notSent` tells
 * the look. A task that runs after that sends nothing.
 */
export class PressStart<C> {
  private isTaken = false
  private isOver = false

  constructor(
    private readonly press: SentPress,
    cx: Timed<C>,
    notSent: (cx: C) => void,
  ) {
    const { queue, sender, uiPressId, rowId } = press
    const endUnstarted = (later: C) => {
      this.isOver = queue?.endUnstarted(sender, uiPressId, this.isTaken ? null : rowId) ?? false
      if (this.isOver) notSent(later)
    }
    try {
      cx.timer.after(START_BY_MS, endUnstarted)
    } catch {
      // Herdr refuses a timer once too many calls wait. It refuses the task that sends the press too, and that shows why.
    }
  }

  /** Gives what `send` gives, which hands the press to the queue, or null once the press ended as not sent. */
  send<T>(send: () => T): T | null {
    if (this.isOver) return null
    const sent = send()
    const { queue, sender, uiPressId } = this.press
    if (queue?.outOf(sender, uiPressId)) this.isTaken = true
    return sent
  }

  /** Notes that the look heard from the queue, which took the press or refused it. */
  heard(): void {
    this.isTaken = true
  }
}
