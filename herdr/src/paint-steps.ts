import { div } from 'gpui-kit'
import type { Context, Element, Entity, ViewClass } from 'gpui-kit'
import type { DrawMemory } from './draw-memory'
import { paneContext, rowContext, type PaneContext } from './paint-context'
import { RowEnds } from './paint-row-ends'
import { RowView } from './paint-row-view'
import type { LeavingPage } from './paint-slide'
import type { PaneSight } from './pane-sight'
import { LOOK_TICK_MS } from './status-look'
import { StepTries, waitAfter } from './step-tries'

/**
 * A row of a page: the key its view is kept by, what draws it, the block whose content it shows, if any, and when the
 * time of a button on it ends.
 */
export type PageRow = { key: string; draw: () => Element; blockId?: string; endsAt?: number }

/** A page a step worked out, for draws to show. */
export type Page = {
  rows: PageRow[]
  /** What presses, keys, size reports and the next step read of the page on screen. */
  memory: DrawMemory
  /** Whether it leaves out rows that a longer step would draw. */
  isShort: boolean
  /**
   * The same page with the rows in view by now, at the sizes they reported, which takes a fraction of the work. Null
   * while anything moves, and when a size came that the whole page takes in.
   */
  pickedAgain(): PageWork | null
  /** The pane around its rows. */
  screen(rows: Entity[]): Element
  /** The page as it slides out. */
  leaving: LeavingPage
  /** Ends its slide, so none plays as a hidden pane comes back. */
  rest(): void
  /** Runs as the first draw of the page ends, and again when Herdr cut off that draw. Presses act on the page from then. */
  shown(cx: Context): void
  /** Runs once Herdr has drawn all its rows too. Gives when to work out the next page, or null. */
  drew(cx: PaneContext): number | null
  /** When to pick rows again so more of the list is measured, or null. */
  picksAgainAt(): number | null
}

/** A page in the making. Each `yield` is a place where Herdr may take a key or a click before the rest. */
export type PageWork<T = Page> = Generator<void, T>

/** What the pane works out its pages with. */
type PaneWork = {
  /** Runs one part of what the next page needs, in a call of its own. Gives whether there was one. */
  prepare(cx: PaneContext): boolean
  /** With `isShort`, the page has no moves and only the rows in view, and shows the sessions the last try began with. */
  workOut(cx: PaneContext, isShort: boolean): PageWork
  /** What Herdr tells the pane only by drawing it. */
  facts(): string
  /** Whether the pane knows the tab it is in. A page worked out before could show another session's inbox. */
  isPlaced(): boolean
  /** The terminal the person is in, as Herdr tells it. */
  focused(): string | null
  /** Whether `herdr-app check` draws the pane. It ends before a timer fires, and fails a mod that set one. */
  isChecking(): boolean
  sight: PaneSight
  /** Runs before a page is worked out for a hidden pane. */
  hide(): void
  /** Runs as the pane comes back into sight, before its next page is worked out. */
  cameBack(cx: PaneContext): void
}

type PaneTask = (cx: PaneContext) => void

type Releasable = { release(): unknown }

/** The step to come, and when. */
type NextStep = { at: number; timer: { cancel(): void } }

/** The page last worked out. */
type Latest = {
  page: Page
  draws: ReadonlyMap<string, PageRow['draw']>
  /** The rows Herdr has yet to draw to their end, and `PANE` until it drew the pane around them. */
  undrawn: Set<string>
  isDrawn: boolean
  /** Whether it draws every row anew, so none still shows what an earlier page held. */
  isAllNew: boolean
  /** What to let go of once Herdr drew it. */
  leaving: readonly Releasable[]
}

/** How long a call goes on to the next part of a page. The rest waits for a call of its own. */
const CALL_MS = 50
/**
 * How many pages in a row a change may drop half made. The next one is worked out in one call. When Herdr stops that call,
 * the pages after it are worked out in parts again.
 */
const MOST_DROPPED = 2

const PANE = 'the pane itself'
/** How often the pane asks for a draw Herdr cut off again before it goes on without the rows that did not finish. */
const MOST_DRAWS_AGAIN = 3

/** gpui-kit's types declare `cx.new` as a constructor of the context, though it is a method. */
type MakesViews = { new: (Class: ViewClass, props: unknown) => Entity }
const newView = (cx: Context, Class: ViewClass, props: unknown): Entity =>
  (cx as unknown as MakesViews).new(Class, props)

/**
 * Works out each page in a timer's step, which Herdr gives 500 ms, and draws the last finished one. Herdr stops a draw
 * past 50 ms and shows an error over the pane, so a draw only makes elements, and each row has a view of its own. A
 * step Herdr cuts off leaves the last page and its presses as they were, and `StepTries` says when to try again.
 *
 * The whole app waits while a call runs, so a long step takes several. A change between two of them drops the half-made
 * page, since what it was worked out from may be gone.
 */
export class PaneSteps {
  private latest: Latest | null = null
  /** The page on screen, or null before the first one. */
  onScreen: Page | null = null
  private readonly rows = new Map<string, Entity>()
  /** What each row's last finished draw was, which is what it shows. */
  private readonly shows = new Map<string, PageRow['draw']>()
  private readonly tries = new StepTries()
  private half: PageWork | null = null
  private dropped = 0
  private isAsked = true
  /** Whether more than the list's scroll and its rows' sizes asked for the next page. */
  private isAnew = true
  /** Whether the timer set last is for rows picked again. */
  private isTimerForRows = false
  private nextStep: NextStep | null = null
  private factsOfStep = ''
  /**
   * How often the person moved the selection, a fold or the page: by now, by their last move to a page or tab, by the
   * last step, and by the page on screen.
   */
  private moves = { made: 0, toPage: 0, inStep: 0, onScreen: 0 }
  private wasFocused: string | null = null
  private handed: PaneTask[] = []
  private wake: (() => void) | null = null
  private readonly going = new Set<Releasable>()
  /** How many draws in a row Herdr cut off, and whether the pane is yet to ask for the last one again. */
  private cutDraws = 0
  private isDrawAgainSet = false
  /** The rows whose draws did not finish when the pane went on without them. */
  private readonly stuck = new Set<string>()
  /** The views of rows that got a new one, which the pane may still show. */
  private replaced: Entity[] = []
  private readonly ends = new RowEnds()
  /** Whether an event on a row is running, whose tasks and text fields would end with the row. A draw clears a cut one's. */
  isInRow = false

  constructor(private readonly work: PaneWork) {}

  /** The page the pane shows next, or shows by now. */
  get page(): Page | null {
    return this.latest?.page ?? null
  }

  private get isUndrawn(): boolean {
    return this.latest !== null && !this.latest.isDrawn
  }

  /** Lets rows wake the pane, and works out the first page, or leaves it to the first draw. */
  init(cx: Context): void {
    if (!this.work.isChecking()) {
      this.wakeOnAsk(cx)
      cx.timer.every(LOOK_TICK_MS, own => this.stepHidden(own))
    }
    if (!this.work.isPlaced()) return
    this.tries.starts('prepare', cx)
    this.step(cx, Date.now())
  }

  private wakeOnAsk(cx: Context): void {
    cx.spawn(async paneCx => {
      for (;;) {
        await new Promise<void>(resolve => {
          this.wake = resolve
        })
        paneCx.notify()
      }
    })
  }

  /** Works out a page Herdr shows as the pane comes back, when one is due. No draw of a hidden pane sets the step. */
  private stepHidden(cx: Context): void {
    const isPageDue = this.isAsked && this.half === null
    if (!isPageDue || !this.work.sight.takesHiddenPage(Date.now(), () => this.work.isPlaced())) return
    this.work.hide()
    this.setStep(cx)
  }

  /** `cx` for an event or task of the pane's own. */
  contextOf(cx: Context): PaneContext {
    return paneContext(cx, () => this.askFromPane())
  }

  private askFromPane(): void {
    this.askAnew()
    this.work.sight.drawAsked(Date.now())
  }

  /** `cx` for what the person did in the pane outside its rows. */
  inputContextOf(cx: Context): PaneContext {
    return paneContext(
      cx,
      () => this.askForInput(),
      () => this.askFromPane(),
    )
  }

  /**
   * Runs what the person did on a row, within the event. So it acts on the page the row shows, whatever page comes next.
   * Only the tasks it starts wait for a call of the pane's.
   */
  inRow(cx: Context, run: PaneTask): void {
    const ask = () => {
      this.askForInput()
      this.wakePane()
    }
    this.isInRow = true
    this.acted()
    run(rowContext(cx, ask, (task, isAgain) => this.hand(task, isAgain)))
    this.isInRow = false
  }

  /** The person acted on the rows they see. A half-made page that sorts them afresh is dropped, so none moves under them. */
  acted(): void {
    const couldSort = this.work.sight.acted()
    if (couldSort && this.half !== null) this.askAnew()
  }

  /** `cx` for what follows the list's scroll, which only the last part of a page reads, so a half-made page goes on. */
  scrollContextOf(cx: Context): PaneContext {
    return paneContext(cx, () => {
      this.isAsked = true
      this.tries.heard()
    })
  }

  /**
   * Takes a size a row reported, and asks for a step when `isDrawDue`. It leaves the waits after a cut as they are. A
   * half-made page began without the size.
   */
  sized(isDrawDue: boolean): void {
    if (this.half !== null) this.askAnew()
    else if (isDrawDue) this.isAsked = true
    else return
    this.wakePane()
  }

  private dropHalf(): void {
    if (this.half === null) return
    this.half = null
    this.dropped += 1
  }

  /**
   * Runs `task` in a call of the pane's, for an event on a row. Only a timer that the pane sets in a draw, or in another
   * of its timers, is the pane's. With `isAgain` the task waits for the next such call, without a draw for it.
   */
  hand(task: PaneTask, isAgain = false): void {
    this.handed.push(task)
    if (!isAgain) this.wakePane()
  }

  /** Runs what rows handed over. A timer of the pane's calls it too, since a hidden pane draws nothing. */
  startHanded(cx: PaneContext): void {
    for (let left = this.handed.length; left > 0; left -= 1) this.handed.shift()?.(cx)
  }

  /** Lets go of `held` once Herdr has drawn every row without it. Until then the rows on screen may show it. */
  releaseOnceDrawn(held: Releasable): void {
    this.going.add(held)
  }

  /** Asks for no more steps, once the pane closes. */
  close(): void {
    this.tries.close()
  }

  private wakePane(): void {
    const { wake } = this
    this.wake = null
    wake?.()
  }

  render(cx: Context): Element {
    this.tries.sawOutside(cx)
    this.isInRow = false
    if (this.work.sight.drew(Date.now())) {
      this.page?.rest()
      this.work.cameBack(this.contextOf(cx))
      this.askAnew()
    }
    const { latest } = this
    if (!this.work.isChecking()) this.setCalls(cx)
    if (latest === null) return div()
    const { page, undrawn } = latest
    const screen = page.screen(page.rows.map(row => this.viewOf(row.key)))
    if (undrawn.has(PANE)) {
      this.onScreen = page
      this.moves.onScreen = this.moves.inStep
      page.shown(cx)
      if (latest.isAllNew) latest.leaving = [...this.going]
      undrawn.delete(PANE)
      this.stuck.delete(PANE)
    }

    return screen
  }

  /** Sets the calls that follow this draw. */
  private setCalls(cx: Context): void {
    if (this.handed.length > 0) cx.timer.after(0, own => this.startHanded(this.contextOf(own)))
    if (this.isUndrawn) cx.timer.after(0, own => this.drew(own))
    else if (this.facts() !== this.factsOfStep) this.askAnew()
    this.hearFocus()
    this.setStep(cx)
  }

  /** The person going to another terminal starts the waits over, as their input in the pane does. */
  private hearFocus(): void {
    const focused = this.work.focused()
    if (focused !== this.wasFocused) this.tries.heard()
    this.wasFocused = focused
  }

  private facts(): string {
    return this.work.facts()
  }

  private askAnew(): void {
    this.dropHalf()
    this.askWhole()
  }

  private askForInput(): void {
    this.work.sight.used(Date.now())
    this.askAnew()
    this.tries.heard()
  }

  private askWhole(): void {
    this.isAsked = true
    this.isAnew = true
  }

  private viewOf(key: string): Entity {
    const view = this.rows.get(key)
    if (view === undefined) throw new Error(`no view for the row ${key}`)
    return view
  }

  private drawRow(key: string): Element {
    const draw = this.latest?.draws.get(key)
    const el = draw?.() ?? div()
    if (draw) this.shows.set(key, draw)
    this.latest?.undrawn.delete(key)
    this.stuck.delete(key)

    return el
  }

  /** Takes a move of the selection, a fold or the page. Until a page drawn with it shows, no key acts on a row. */
  moved(isToPage = false): void {
    this.moves.made += 1
    if (isToPage) this.moves.toPage = this.moves.made
  }

  /** Whether the person went to a page or tab that is not drawn yet. */
  get isPageBehind(): boolean {
    return this.moves.toPage > this.moves.onScreen
  }

  /**
   * Whether the screen does not show yet what a key would act on: a move the person made, or the row of block `blockId`
   * as the page on screen holds it, since Herdr stopped its draw. A click acts on what is shown.
   */
  isBehind(blockId?: string): boolean {
    if (this.moves.made !== this.moves.onScreen) return true
    const row = this.onScreen?.rows.find(r => r.blockId === blockId)
    return row !== undefined && this.shows.get(row.key) !== row.draw
  }

  private setStep(cx: Context): void {
    if (this.tries.isWoken()) {
      if (this.isTimerForRows) this.isAsked = true
      else this.askWhole()
    }
    if (this.isAsked) this.stepIn(this.tries.msUntilNext(), cx)
  }

  /**
   * Sets the next step in a call of its own, so Herdr takes a key or a click between two calls. One set for later comes
   * forward, as when the person presses something during a long wait.
   */
  private stepIn(ms: number, cx: Context): void {
    const at = Date.now() + ms
    if (this.nextStep !== null && this.nextStep.at <= at) return
    this.nextStep?.timer.cancel()
    this.nextStep = { at, timer: cx.timer.after(ms, own => this.stepIfAsked(own)) }
  }

  private stepIfAsked(cx: Context): void {
    const startedAt = Date.now()
    this.nextStep = null
    this.tries.sawOutside(cx)
    const { half } = this
    if (half !== null) return this.goOn(half, cx, startedAt)
    const isWaitingForDraw = this.isUndrawn && !this.work.sight.isOut
    if (!this.isAsked || isWaitingForDraw || !this.work.isPlaced()) return
    if (this.tries.msUntilNext() > 0) return this.setStep(cx)
    const pickedAgain = this.pickedAgain()
    if (pickedAgain !== null) {
      this.isAsked = false
      return this.goOn(pickedAgain, cx, startedAt)
    }
    this.tries.starts('prepare', cx)
    if (!this.work.prepare(this.contextOf(cx))) return this.step(cx, startedAt)
    this.tries.ends()
    this.stepIn(0, cx)
  }

  /** The page on screen as its scroll and its rows' sizes change it, or null when the next page needs all its work. */
  private pickedAgain(): PageWork | null {
    const isWhole = this.isAnew || this.tries.isShort() || this.facts() !== this.factsOfStep
    return isWhole ? null : (this.page?.pickedAgain() ?? null)
  }

  private step(cx: Context, startedAt: number): void {
    this.isAsked = false
    this.isAnew = false
    this.factsOfStep = this.facts()
    this.moves.inStep = this.moves.made
    this.goOn(this.work.workOut(this.contextOf(cx), this.tries.isShort()), cx, startedAt)
  }

  /**
   * Works out as much of a page as fits the call that began at `startedAt`, and shows it once it is whole. A call that
   * goes on with a page always works out a part of it.
   */
  private goOn(work: PageWork, cx: Context, startedAt: number): void {
    this.tries.starts('page', cx)
    const isBegun = this.half === work
    this.half = null
    const hasDroppedMost = this.dropped >= MOST_DROPPED
    if (hasDroppedMost) this.dropped = 0
    const isInOneCall = hasDroppedMost || this.work.isChecking()
    const until = isInOneCall ? Infinity : startedAt + CALL_MS
    let part = isBegun ? work.next() : null
    while (part?.done !== true && Date.now() < until) part = work.next()
    if (part?.done === true) return this.show(part.value, cx)
    this.tries.ends()
    this.half = work
    this.stepIn(0, cx)
  }

  private show(page: Page, cx: Context): void {
    this.dropped = 0
    const draws = new Map(page.rows.map(row => [row.key, row.draw]))
    const changed = [...draws].flatMap(([key, draw]) => (this.isDrawnBy(key, draw) ? [] : [key]))
    for (const key of changed) {
      const kept = this.rows.get(key)
      const isStuck = this.stuck.has(key)
      if (kept && isStuck) this.replaced.push(kept)
      if (kept && !isStuck) cx.notify(kept)
      else this.rows.set(key, newView(cx, RowView, { draw: () => this.drawRow(key) }))
    }
    const undrawn = new Set([PANE, ...changed])
    const isAllNew = changed.length === draws.size
    this.latest = { page, draws, undrawn, isDrawn: false, isAllNew, leaving: [] }
    this.tries.finished(page.isShort)
    cx.notify()
    if (!this.work.isChecking()) for (const row of page.rows) this.ends.set(row, () => this.rows.get(row.key), cx)
  }

  private isDrawnBy(key: string, draw: PageRow['draw']): boolean {
    const { latest } = this
    return latest !== null && latest.draws.get(key) === draw && !latest.undrawn.has(key)
  }

  private drew(cx: Context): void {
    const { latest } = this
    if (latest === null || latest.isDrawn) return
    const { undrawn } = latest
    const isWaiting = [...undrawn].some(key => !this.stuck.has(key))
    if (isWaiting && this.cutDraws < MOST_DRAWS_AGAIN) return this.setDrawAgain(cx)
    for (const key of undrawn) this.stuck.add(key)
    this.cutDraws = undrawn.size === 0 ? 0 : this.cutDraws + 1
    const tryAt = undrawn.size === 0 ? null : Date.now() + waitAfter(this.cutDraws)
    this.isTimerForRows = false
    if (undrawn.has(PANE)) {
      latest.isDrawn = true
      this.tries.wakeAt(tryAt, false, cx)
      return this.setStep(cx)
    }
    this.tries.starts('drew', cx)
    for (const [key, view] of this.rows) {
      if (latest.draws.has(key)) continue
      this.rows.delete(key)
      this.shows.delete(key)
      view.release()
    }
    for (const view of this.replaced.splice(0)) view.release()
    for (const held of undrawn.size === 0 ? latest.leaving : []) {
      this.going.delete(held)
      held.release()
    }
    const wakeAt = Math.min(latest.page.drew(this.contextOf(cx)) ?? Infinity, tryAt ?? Infinity)
    const rowsAt = latest.page.picksAgainAt() ?? Infinity
    latest.isDrawn = true
    this.tries.ends()
    this.isTimerForRows = rowsAt < wakeAt
    this.tries.wakeAt(Math.min(wakeAt, rowsAt), latest.page.isShort, cx)
    if (this.facts() !== this.factsOfStep) this.askAnew()
    this.setStep(cx)
  }

  private setDrawAgain(cx: Context): void {
    if (this.isDrawAgainSet) return
    this.isDrawAgainSet = true
    this.cutDraws += 1
    cx.timer.after(waitAfter(this.cutDraws), own => this.drawAgain(own))
  }

  /**
   * Asks again for the draws Herdr cut off. After a few of them `drew` goes on without those rows, so one row cannot hold
   * back every later page. Each such row gets a new view with the next page, whose sizes Herdr reports again.
   */
  private drawAgain(cx: Context): void {
    this.isDrawAgainSet = false
    if (!this.isUndrawn) return
    for (const key of this.latest?.undrawn ?? []) {
      const view = this.rows.get(key)
      if (view) cx.notify(view)
    }
    cx.notify()
  }
}
