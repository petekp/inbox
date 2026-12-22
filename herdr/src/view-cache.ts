import type { SessionView } from '../../core/view/session-view'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiState } from '../../core/view/ui-controller-types'
import type { ReadSession } from '../../core/remote/herdr-read'
import { hasAgeTurned } from './ages'
import { HERDR_LOOK } from './controller'
import { readView } from './screen'
import { withReadShown } from './shown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { placingTimes, viewInputsKey, viewInputsOf } from './view-inputs'

type Read = Extract<ReadSession, { is: 'read' }>

/** The read, controller state and presses drawn applied that the look shows, or null before a read. */
type Shown = { read: Read; ui: UiState; shown: readonly ShownPress[]; machine: string | null } | null

/** `times` are the ones `viewInputsKey` compares, and `inputsKey` its key for the state the view was built for. */
type Kept = NonNullable<Shown> & { view: SessionView; until: number; times: number[]; inputsKey: string }

const timesOf = (read: Read, readShown: Read): number[] => [
  ...placingTimes(read.session),
  ...(readShown === read ? [] : placingTimes(readShown.session)),
]

/** What `prepare` uses of the look's context: a timer and a request to draw again. */
type LookContext = { timer: { after(ms: number, fn: (cx: LookContext) => void): { cancel(): void } }; notify(): void }

/**
 * The session's view for one read, what it reads of the controller's state (`viewInputsOf`) and the presses the look
 * draws applied, built once and kept until the clock changes it (`readWakeAt`). Herdr stops a draw that runs past
 * 50 ms, and an event, task or timer past 500 ms, so the look builds the view in `prepare`, where its read or state
 * changes and when the clock changes it, and a draw reads it with `drawn`.
 */
export class ViewCache {
  private kept: Kept | null = null
  private timer: { cancel(): void } | null = null

  constructor(private readonly shown: () => Shown) {}

  /** The view the look shows at `now`: the kept one while its read and state are shown and the clock has not changed it. */
  at(now: number): SessionView | null {
    const s = this.shown()

    return s === null ? null : this.current(s, now).view
  }

  /**
   * The view a draw shows. Once the clock has changed the kept view, a draw still shows it and leaves the new build
   * to the timer `prepare` set: a build takes much of a draw's 50 ms, and a build Herdr cuts off keeps nothing, so each
   * later draw would start it again. A draw builds only for a read, state or presses the kept view was not built for.
   */
  drawn(now: number, cx: LookContext): SessionView | null {
    const s = this.shown()
    if (s === null) return null
    const last = this.kept
    const kept = this.keptFor(s, now) ?? this.build(s, now)
    if (kept !== last || this.timer === null) this.wakeAt(kept.until, now, cx)
    return kept.view
  }

  /**
   * Keeps `view`, which the provider built for the read and presses of `s` with nothing held in place, so the first
   * draw of a page builds none. Gives whether it could: a page that holds a row, such as one with a draft, reads its own.
   */
  adopt(s: NonNullable<Shown>, view: SessionView, now: number): boolean {
    const times = timesOf(s.read, withReadShown(s.read, s.shown))
    const inputsKey = viewInputsKey(viewInputsOf(s.ui, now), times)
    if (inputsKey !== viewInputsKey(viewInputsOf(freshUi(HERDR_LOOK), now), times)) return false
    this.kept = { ...s, view, until: readWakeAt(s.ui, view, now) ?? Infinity, times, inputsKey }
    return true
  }

  /** Stops the timer `prepare` set, once the pane shows another page. */
  rest(): void {
    this.timer?.cancel()
    this.timer = null
  }

  /**
   * Builds the view outside a draw, afresh with `isFresh` for the ages it draws, which change each minute without a
   * wake. It builds the view again and draws when the clock changes it.
   */
  prepare(cx: LookContext, isFresh = false): void {
    this.rest()
    const s = this.shown()
    if (s === null) return
    const now = Date.now()
    const { until } = isFresh ? this.build(s, now) : this.current(s, now)
    this.wakeAt(until, now, cx)
  }

  /** Builds the view afresh and draws, when an age it shows reads differently now than at `since`. */
  turnAges(since: number, cx: LookContext): void {
    const k = this.kept
    if (k === null || !hasAgeTurned(k.read.session, k.view, k.ui.unfolded, since, Date.now())) return
    this.prepare(cx, true)
    cx.notify()
  }

  private wakeAt(until: number, now: number, cx: LookContext): void {
    this.timer?.cancel()
    this.timer =
      until === Infinity
        ? null
        : cx.timer.after(Math.max(0, until - now), cx => {
            this.prepare(cx)
            cx.notify()
          })
  }

  private current(s: NonNullable<Shown>, now: number): Kept {
    const k = this.keptFor(s, now)

    return k !== null && now < k.until ? k : this.build(s, now)
  }

  /** The kept view when a build for `s` would read what it was built from, now kept for its controller state. */
  private keptFor(s: NonNullable<Shown>, now: number): Kept | null {
    const k = this.kept
    if (k === null || k.read !== s.read || k.shown !== s.shown || k.machine !== s.machine) return null
    if (k.ui === s.ui) return k
    if (k.inputsKey !== viewInputsKey(viewInputsOf(s.ui, now), k.times)) return null
    const until = now < k.until ? (readWakeAt(s.ui, k.view, now) ?? Infinity) : k.until
    this.kept = { ...k, ui: s.ui, until }

    return this.kept
  }

  private build({ read, ui, shown, machine }: NonNullable<Shown>, now: number): Kept {
    const inputs = viewInputsOf(ui, now)
    const readShown = withReadShown(read, shown)
    const view = readView(readShown, now, inputs.holds, inputs.notes, machine)
    const times = timesOf(read, readShown)
    const until = readWakeAt(ui, view, now) ?? Infinity
    this.kept = { read, ui, shown, machine, view, until, times, inputsKey: viewInputsKey(inputs, times) }

    return this.kept
  }
}
