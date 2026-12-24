type Timer = { cancel(): void }
type StepContext = { timer: { after(ms: number, fn: (cx: StepContext) => void): Timer }; notify(): void }

/** What a call of the pane works on: what the page needs first, the page, or what follows once Herdr drew it. */
type StepPart = 'prepare' | 'page' | 'drew'

/** How long Herdr lets a timer's call run. */
const CALL_LIMIT_MS = 500

/**
 * How long after a cut the pane tries again, by how many steps Herdr cut in a row, and then the last of these for as long
 * as the pane shows. A cut step can hold up the whole app for 500 ms, so the waits grow.
 */
const WAITS_MS = [150, 500, 1_500, 5_000, 10_000] as const
const LONGEST_WAIT_MS = 10_000

/** With no cut since the waits started over, the wait is the shortest. */
export const waitAfter = (cuts: number): number => WAITS_MS[Math.max(0, cuts - 1)] ?? LONGEST_WAIT_MS

/** Input after this long starts the waits over again. A cut step holds back the next key of a held one for half of it. */
const INPUT_PAUSE_MS = 2 * CALL_LIMIT_MS

/** Herdr draws no hidden pane. A try whose draw comes this long after its timer waited for the pane to show. */
const HIDDEN_AFTER_MS = 1_000

/**
 * When the pane works out its next page. Herdr cuts off a call past 500 ms and tells the pane nothing, so each step sets
 * a timer as it starts, and one still running at a later call was cut off. The step after a cut is short, and a longer
 * one follows after the same wait. Only what the person does starts the waits over. A change to a session waits its turn,
 * and a held key or a long scroll starts them over once, since a cut step would otherwise hold up the app every time.
 */
export class StepTries {
  private timer: Timer | null = null
  private running: StepPart | null = null
  /** How many steps Herdr cut off since the last whole page, or since the waits started over. */
  private cuts = 0
  private cutAt = -Infinity
  /** Whether Herdr cut off the last page. */
  private isAfterCut = false
  /** Until when pages stay short. */
  private longerAt = -Infinity
  /** Whether the person's input started the waits over since the last whole page, and when it last came. */
  private isHeard = false
  private heardAt = -Infinity
  /** When the timer last asked for a step that no draw has started yet. */
  private wokenAt: number | null = null

  starts(part: StepPart, cx: StepContext): void {
    this.running = part
    this.set(CALL_LIMIT_MS, cx, own => this.sawOutside(own))
  }

  /** Runs outside a step. Every script shares one thread, so a step still running here was cut off. */
  sawOutside(cx: StepContext): void {
    const { running } = this
    if (running === null) return
    this.running = null
    if (running === 'page') this.isAfterCut = true
    this.cuts += 1
    this.cutAt = Date.now()
    this.wakeIn(waitAfter(this.cuts), cx)
  }

  /** Whether the next page leaves out what a step can do without. */
  isShort(): boolean {
    return this.isAfterCut || Date.now() < this.longerAt
  }

  ends(): void {
    this.running = null
    this.close()
  }

  /** Ends the step of a page, which `isShort` says left out rows. */
  finished(isShort: boolean): void {
    if (!isShort) {
      this.startOver()
      this.isHeard = false
    } else if (this.isAfterCut) this.longerAt = Date.now() + waitAfter(this.cuts)
    this.isAfterCut = false
    this.cutAt = -Infinity
    this.ends()
  }

  /** Starts the waits over for what the person did, but once until a whole page comes or their input pauses. */
  heard(): void {
    const isPaused = Date.now() - this.heardAt > INPUT_PAUSE_MS
    this.heardAt = Date.now()
    if (this.isHeard && !isPaused) return
    this.isHeard = true
    this.startOver()
  }

  private startOver(): void {
    this.cuts = 0
    this.longerAt = -Infinity
  }

  /** How long the next step waits: not at all, or until the wait after a cut is over. */
  msUntilNext(): number {
    return Math.max(0, this.cutAt + waitAfter(this.cuts) - Date.now())
  }

  /** Asks for a step at `at`, and for a longer one than a short page had. */
  wakeAt(at: number | null, isShort: boolean, cx: StepContext): void {
    const wakesAt = Math.min(at ?? Infinity, isShort ? this.longerAt : Infinity)
    if (wakesAt < Infinity) this.wakeIn(Math.max(0, wakesAt - Date.now()), cx)
  }

  /** Whether the timer asked for a step since the last call. */
  isWoken(): boolean {
    const { wokenAt } = this
    this.wokenAt = null
    if (wokenAt !== null && Date.now() - wokenAt > HIDDEN_AFTER_MS) this.startOver()
    return wokenAt !== null
  }

  close(): void {
    this.timer?.cancel()
    this.timer = null
  }

  private wakeIn(ms: number, cx: StepContext): void {
    this.set(ms, cx, own => {
      this.wokenAt = Date.now()
      own.notify()
    })
  }

  private set(ms: number, cx: StepContext, run: (cx: StepContext) => void): void {
    this.close()
    this.timer = cx.timer.after(ms, run)
  }
}
