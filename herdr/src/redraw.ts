type Timer = { cancel(): void }

type RedrawContext = { timer: { after(ms: number, fn: (cx: { notify(): void }) => void): Timer } }

/**
 * How long after a draw starts the look asks for another if that one never ends, by how many times in a row it has
 * already asked. After the last of these it asks no more, so a list that can never be drawn in time stops trying. A draw
 * that anything else asks for, such as a press, starts the count over.
 */
const RETRY_MS = [150, 500, 1500]

/**
 * How long after a retry's timer a draw still counts as that retry. Herdr draws no hidden pane, so a retry that comes
 * due there draws nothing, and the draw when the pane shows again is not one.
 */
const RETRY_STARTS_MS = 1_000

/**
 * How long after the draw that follows a stopped one a draw still counts as another try. That draw leaves out the rows
 * out of view, so it can finish where the wider one the look asks for a frame later is stopped again.
 */
const WIDER_STARTS_MS = 250

/**
 * The timer for the look's next draw. Herdr stops a draw that runs too long: it keeps the last tree on screen, shows an
 * error over it, and tells the look nothing. So each draw sets a timer as it starts, and one that ends replaces it
 * with the wake it needs, or none.
 */
export class Redraw {
  private timer: Timer | null = null
  /** Until when a draw that starts counts as another try. */
  private retryUntil = -Infinity
  private retries = 0
  private isDrawing = false
  /** Whether Herdr stopped the draw before this one. */
  isAfterStop = false

  starts(cx: RedrawContext): void {
    this.isAfterStop = this.isDrawing
    this.isDrawing = true
    this.retries = Date.now() < this.retryUntil ? this.retries + 1 : 0
    this.retryUntil = -Infinity
    this.close()
    const wait = RETRY_MS[this.retries]
    if (wait === undefined) return
    this.timer = cx.timer.after(wait, next => {
      this.retryUntil = Date.now() + RETRY_STARTS_MS
      next.notify()
    })
  }

  ends(wakeInMs: number | null, cx: RedrawContext): void {
    this.isDrawing = false
    if (this.isAfterStop) this.retryUntil = Date.now() + WIDER_STARTS_MS
    this.close()
    if (wakeInMs !== null) this.timer = cx.timer.after(Math.max(0, wakeInMs), next => next.notify())
  }

  /** Asks for no more draws, once the pane closes. */
  close(): void {
    this.timer?.cancel()
    this.timer = null
  }
}
