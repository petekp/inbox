import type { SessionView } from '../../core/view/session-view'
import { notesOf } from '../../core/view/ui-controller'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { holdsOf } from '../../core/view/ui-controller-reply'
import type { UiState } from '../../core/view/ui-controller-types'
import type { ReadSession } from '../../core/remote/herdr-read'
import { readView } from './screen'
import { withReadShown } from './shown-press'
import type { ShownPress } from '../../core/view/shown-press'

type Read = Extract<ReadSession, { is: 'read' }>

/** The read, controller state and presses drawn applied that the look shows, or null before a read. */
type Shown = { read: Read; ui: UiState; shown: readonly ShownPress[]; machine: string | null } | null

type Views = { view: SessionView; published: SessionView }

type Kept = NonNullable<Shown> & { until: number } & Views

/** What `prepare` uses of the look's context: a timer and a request to draw again. */
type LookContext = { timer: { after(ms: number, fn: (cx: LookContext) => void): { cancel(): void } }; notify(): void }

/**
 * The session's view for one read, one controller state and the presses the look draws applied, built once and kept
 * until the clock changes it (`readWakeAt`). Herdr stops a draw that runs past 50 ms, and an event, task or timer past
 * 500 ms, so the look builds the view in `prepare`, where its read or state changes and when the clock changes it, and
 * a draw reads it with `drawn`.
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
    const k = this.kept
    const isBuilt = k === null || !isSameShown(k, s)
    const views = isBuilt ? this.build(s, now) : k
    if (isBuilt || this.timer === null) this.wakeAt(views.until, now, cx)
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
    const k = this.kept

    return k !== null && isSameShown(k, s) && now < k.until ? k : this.build(s, now)
  }

  private build({ read, ui, shown, machine }: NonNullable<Shown>, now: number): Kept {
    const holds = holdsOf(ui, now)
    const published = readView(read, now, holds, notesOf(ui), machine)
    const view = shown.length === 0 ? published : readView(withReadShown(read, shown), now, holds, notesOf(ui), machine)
    this.kept = { read, ui, shown, machine, view, published, until: readWakeAt(ui, view, now) ?? Infinity }

    return this.kept
  }
}

const isSameShown = (k: Kept, s: NonNullable<Shown>): boolean =>
  k.read === s.read && k.ui === s.ui && k.shown === s.shown && k.machine === s.machine
