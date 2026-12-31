import type { SessionView, UndrawableView } from '../../core/view/session-view'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { holdsOf } from '../../core/view/ui-controller-reply'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiState } from '../../core/view/ui-controller-types'
import type { ReadSession } from '../../core/remote/herdr-read'
import { currentUntil, hasAgeTurned } from './ages'
import { HERDR_LOOK } from './controller'
import { stepsUnder } from './draw-coordinator'
import { KeptSteps } from './kept-steps'
import type { KeepSteps } from './kept-steps'
import { CutTries } from './own-step'
import { drawableReadView, undrawableReadView } from './screen'
import { withReadShown } from './shown-press'
import type { ShownPress } from '../../core/view/shown-press'
import { noteEndTimes, placingTimes, viewInputsKey, viewInputsOf } from './view-inputs'
import type { PlacingTime } from './view-inputs'

type Read = Extract<ReadSession, { is: 'read' }>

/** The read, controller state and presses drawn applied that the look shows, or null before a read. */
export type Shown = { read: Read; ui: UiState; shown: readonly ShownPress[]; machine: string | null } | null

/**
 * `times` and `readShown`, the read with the presses drawn applied, are what `viewInputsKey` compares, and `inputsKey`
 * is its key for the state the view was built for.
 */
type BuiltFor = NonNullable<Shown> & { times: PlacingTime[]; readShown: Read; inputsKey: string }
/** `currentUntil` is when the clock alone next changes a text drawn from the session, and `until` when it changes `view`. */
type Kept = BuiltFor & { view: SessionView; until: number; currentUntil: number }

/** A build whose first part has ended. */
type Started = BuiltFor & { now: number; undrawable: UndrawableView }

const timesOf = (read: Read, readShown: Read, now: number): PlacingTime[] =>
  (readShown === read ? [read] : [read, readShown]).flatMap(({ session }) => [
    ...placingTimes(session),
    ...noteEndTimes(session, now),
  ])

/** What `prepare` uses of the look's context: a timer and a request to draw again. */
type LookContext = { timer: { after(ms: number, fn: (cx: LookContext) => void): { cancel(): void } }; notify(): void }

/**
 * The session's view for one read, what it reads of the controller's state (`viewInputsOf`) and the presses the look
 * draws applied, built once and kept until the clock changes it (`readWakeAt`). Herdr cuts off a call past 500 ms, so
 * `buildPart` builds it in two parts before the step that works out a page. A third builds a coordinator's step list,
 * for the sessions its last page drew. `CutTries` says when a part Herdr cut off is due again, and the page shows the
 * last view until then.
 */
export class ViewCache {
  private kept: Kept | null = null
  private started: Started | null = null
  private readonly tries = new CutTries<Read>()
  private readonly steps = new KeptSteps()
  /** Whether an age the kept view shows has turned. */
  private isAged = false
  /** Whether no page has begun to be worked out from the kept view. */
  private isUnused = false
  private timer: { cancel(): void } | null = null

  constructor(private readonly shown: () => Shown) {}

  /** The view a page shows, which is an older one while a build waits. */
  drawn(now: number, cx: LookContext): SessionView | null {
    const s = this.shown()
    if (s === null) return null
    const kept = this.keptFor(s, now) ?? this.kept
    this.isUnused = false
    if (kept !== null && this.timer === null) this.wakeAt(kept.until, now, cx)

    return kept?.view ?? null
  }

  /** What keeps a coordinator's step list built from `view`, or null while a build waits, so `view` is an older one. */
  stepsKeeper(view: SessionView, now: number): KeepSteps | null {
    const s = this.shown()
    const kept = s && this.current(s, now)

    return kept?.view === view ? this.steps.keeperFor(kept, now) : null
  }

  /** The view kept for `s`, or null while its build waits. */
  keptView(s: NonNullable<Shown>): SessionView | null {
    return this.keptFor(s, Date.now())?.view ?? null
  }

  /** The last view built, which can be older than what the look shows now. */
  get lastView(): SessionView | null {
    return this.kept?.view ?? null
  }

  /** Whether the kept view is of `read` and no page has begun to be worked out from it. */
  isUnusedOf(read: Read): boolean {
    return this.isUnused && this.kept?.read === read
  }

  /** Whether a build for `s` has begun or ended, and Herdr did not cut off its last part. */
  hasBegun(s: NonNullable<Shown>): boolean {
    const now = Date.now()
    const isStarted = this.started !== null && isFor(this.started, s, now)
    return !this.tries.isCut && (isStarted || this.keptFor(s, now) !== null)
  }

  /** Whether a build for `read` may run by now. */
  isDue(read: Read): boolean {
    return this.tries.isDue(read, Date.now())
  }

  /** Runs one part of building the view the next page shows, when one is needed and due. Gives whether it ran one. */
  buildPart(cx: LookContext): boolean {
    const s = this.shown()
    const now = Date.now()
    if (s === null) return false
    const built = this.isAged ? null : this.current(s, now)
    const dueUnder = built !== null && s.ui.tab === 'overview' ? this.steps.dueUnder(built.view, now) : null
    const isBuilt = built !== null && dueUnder === null
    if (isBuilt || !this.tries.isDue(s.read, now)) return false
    this.tries.cutOff(s.read, now)
    this.wakeAt(this.tries.dueAt(s.read), now, cx)
    const { started } = this
    if (built !== null && dueUnder !== null) {
      const { view, readShown, ui } = built
      const keepSteps = this.steps.keeperFor(built, now)
      stepsUnder({ view, session: readShown.session, now, under: dueUnder, keepSteps }, holdsOf(ui, now))
      this.wakeAt(built.until, now, cx)
    } else if (started === null || !isFor(started, s, now)) this.started = start(s, now)
    else {
      this.keep(started, drawableReadView(started.read, started.undrawable), started.now)
      this.wakeAt(this.kept?.until ?? Infinity, now, cx)
    }
    this.tries.finished()

    return true
  }

  /**
   * Keeps `view`, which the provider built for the read and presses of `s` with nothing held in place, so the first
   * draw of a page builds none. Gives whether it could: a page that holds a row, such as one with a draft, reads its own.
   */
  adopt(s: NonNullable<Shown>, view: SessionView, now: number): boolean {
    const readShown = withReadShown(s.read, s.shown)
    const times = timesOf(s.read, readShown, now)
    const keyFor = (ui: UiState) => viewInputsKey(viewInputsOf(ui, now), times, readShown.session)
    const inputsKey = keyFor(s.ui)
    if (inputsKey !== keyFor(freshUi(HERDR_LOOK))) return false
    this.keep({ ...s, times, readShown, inputsKey }, view, now)
    return true
  }

  /** Stops the timer `prepare` set, once the pane shows another page. */
  rest(): void {
    this.timer?.cancel()
    this.timer = null
  }

  /**
   * Has `buildPart` build the view again for the next page when it is not up to date, and with `isAged` in any case, for
   * the ages it shows, which turn each minute without a wake.
   */
  prepare(cx: LookContext, isAged = false): void {
    this.isAged ||= isAged
    const s = this.shown()
    if (s === null) return this.rest()
    const now = Date.now()
    const kept = this.current(s, now)
    if (kept !== null) this.wakeAt(kept.until, now, cx)
  }

  /** Has the view built again and draws, when an age it shows reads differently now than at `since`. */
  turnAges(since: number, cx: LookContext): void {
    const k = this.kept
    if (k === null || !hasAgeTurned(k.read.session, k.view, since, Date.now())) return
    this.prepare(cx, true)
    cx.notify()
  }

  private wakeAt(until: number, now: number, cx: LookContext): void {
    this.timer?.cancel()
    this.timer = until === Infinity ? null : cx.timer.after(Math.max(0, until - now), cx => cx.notify())
  }

  /** The kept view when it was built for `s` and the clock has not changed it. */
  private current(s: NonNullable<Shown>, now: number): Kept | null {
    const k = this.keptFor(s, now)

    return k !== null && now < k.until ? k : null
  }

  /** The kept view when a build for `s` would read what it was built from, now kept for its controller state. */
  private keptFor(s: NonNullable<Shown>, now: number): Kept | null {
    const k = this.kept
    if (k === null || !isFor(k, s, now)) return null
    if (k.ui === s.ui) return k
    const until = now < k.until ? (readWakeAt(s.ui, k.view, now) ?? Infinity) : k.until
    this.kept = { ...k, ui: s.ui, until }

    return this.kept
  }

  private keep(builtFor: BuiltFor, view: SessionView, now: number): Kept {
    const { read, ui, shown, machine, times, readShown, inputsKey } = builtFor
    this.kept = {
      read,
      ui,
      shown,
      machine,
      times,
      readShown,
      inputsKey,
      view,
      until: readWakeAt(ui, view, now) ?? Infinity,
      currentUntil: currentUntil(readShown.session, view, now),
    }
    this.started = null
    this.isAged = false
    this.isUnused = true

    return this.kept
  }
}

const isFor = (b: BuiltFor, s: NonNullable<Shown>, now: number): boolean =>
  b.read === s.read &&
  b.shown === s.shown &&
  b.machine === s.machine &&
  (b.ui === s.ui || b.inputsKey === viewInputsKey(viewInputsOf(s.ui, now), b.times, b.readShown.session))

/** The first part of a build. */
function start(s: NonNullable<Shown>, now: number): Started {
  const { read, ui, shown, machine } = s
  const inputs = viewInputsOf(ui, now)
  const readShown = withReadShown(read, shown)
  const undrawable = undrawableReadView(readShown, now, inputs.holds, inputs.notes, machine)
  const times = timesOf(read, readShown, now)

  return { ...s, now, undrawable, times, readShown, inputsKey: viewInputsKey(inputs, times, readShown.session) }
}
