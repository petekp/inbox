type Timer = { cancel(): void }

type RedrawContext = { timer: { after(ms: number, fn: (cx: { notify(): void }) => void): Timer } }

/**
 * How long after a draw starts the look asks for another if that one never ends, by how many draws in a row before it
 * did not end. A draw after the last of these asks for none, so a list that can never be drawn in time stops trying.
 */
const RETRY_MS = [150, 500, 1500]

/**
 * The timer for the look's next draw. Herdr stops a draw that runs too long: it keeps the last tree on screen, shows an
 * error over it, and tells the look nothing. So each draw sets a timer as it starts, and one that ends replaces it
 * with the wake it needs, or none.
 */
export class Redraw {
  private timer: Timer | null = null
  private isDrawing = false
  private stopped = 0

  starts(cx: RedrawContext): void {
    this.stopped = this.isDrawing ? this.stopped + 1 : 0
    this.isDrawing = true
    this.set(RETRY_MS[this.stopped] ?? null, cx)
  }

  ends(wakeInMs: number | null, cx: RedrawContext): void {
    this.isDrawing = false
    this.set(wakeInMs, cx)
  }

  /** Asks for no more draws, once the pane closes. */
  close(): void {
    this.timer?.cancel()
    this.timer = null
  }

  private set(ms: number | null, cx: RedrawContext): void {
    this.close()
    if (ms !== null) this.timer = cx.timer.after(Math.max(0, ms), next => next.notify())
  }
}
