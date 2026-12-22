import type { SessionView } from '../../core/view/session-view'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import type { UiState } from '../../core/view/ui-controller-types'
import type { ReadSession } from '../../core/remote/herdr-read'
import { hasAgeTurned } from './ages'
import { readView } from './screen'
import { withReadShown } from './shown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { placingTimes, viewInputsKey, viewInputsOf } from './view-inputs'

type Read = Extract<ReadSession, { is: 'read' }>

/** The read, controller state and presses drawn applied that the look shows, or null before a read. */
type Shown = { read: Read; ui: UiState; shown: readonly ShownPress[]; machine: string | null } | null

type Views = { view: SessionView; published: SessionView }

/** `times` are the ones `viewInputsKey` compares, and `inputsKey` its key for the state the views were built for. */
type Kept = NonNullable<Shown> & { until: number; times: number[]; inputsKey: string } & Views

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
    return this.views(now)?.view ?? null
  }

  /** The view at `now` of the session as its host published it, without the presses the look draws applied. */
  publishedAt(now: number): SessionView | null {
    return this.views(now)?.published ?? null
  }

  /**
   * The views a draw shows. Once the clock has changed the kept views, a draw still shows them and leaves the new build
   * to the timer `prepare` set: a build takes much of a draw's 50 ms, and a build Herdr cuts off keeps nothing, so each
   * later draw would start it again. A draw builds only for a read, state or presses the kept views were not built for.
   */
  drawn(now: number, cx: LookContext): Views | null {
    const s = this.shown()
    if (s === null) return null
    const last = this.kept
    const views = this.keptFor(s, now) ?? this.build(s, now)
    if (views !== last || this.timer === null) this.wakeAt(views.until, now, cx)
    return views
  }

  /**
   * Builds the view outside a draw, afresh with `isFresh` for the ages it draws, which change each minute without a
   * wake. It builds the view again and draws when the clock changes it.
   */
  prepare(cx: LookContext, isFresh = false): void {
    this.timer?.cancel()
    this.timer = null
    const s = this.shown()
    if (s === null) return
    const now = Date.now()
    const views = isFresh ? this.build(s, now) : this.current(s, now)
    this.wakeAt(views.until, now, cx)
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

  private views(now: number): Kept | null {
    const s = this.shown()

    return s === null ? null : this.current(s, now)
  }

  private current(s: NonNullable<Shown>, now: number): Kept {
    const k = this.keptFor(s, now)

    return k !== null && now < k.until ? k : this.build(s, now)
  }

  /** The kept views when a build for `s` would read what they were built from, now kept for its controller state. */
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
    const viewOf = (r: Read) => readView(r, now, inputs.holds, inputs.notes, machine)
    const readShown = withReadShown(read, shown)
    const published = viewOf(read)
    const view = readShown === read ? published : viewOf(readShown)
    const times = [...placingTimes(read.session), ...(readShown === read ? [] : placingTimes(readShown.session))]
    const until = readWakeAt(ui, view, now) ?? Infinity
    this.kept = { read, ui, shown, machine, view, published, until, times, inputsKey: viewInputsKey(inputs, times) }

    return this.kept
  }
}
