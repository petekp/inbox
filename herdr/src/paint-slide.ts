import { View, div } from 'gpui-kit'
import type { Context, Element, Entity } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { copied, type DrawMemory } from './draw-memory'
import type { OpenField } from './paint-field'
import type { Paint, Theme } from './paint-theme'
import { SLIDE_MS, leftOf, type Slide, type SlidingPage } from './slide'

/** How wide the line down a sliding page's edge is. */
const EDGE_LINE = 1

/** Draws a page again as the last finished draw showed it. */
export type DrawAgain = () => Element

/**
 * The page a slide leaves. It is a view of its own, so Herdr gives its draw a time limit apart from the pane's and does
 * not draw it again when the pane draws. gpui-kit makes a view from an event or a task, not from a draw, so a move between
 * pages makes it.
 */
class LeavingPage extends View {
  private draw: DrawAgain | null = null

  override init(props?: { draw?: DrawAgain }): void {
    this.draw = props?.draw ?? null
  }

  render(_cx: Context): Element {
    return this.draw?.() ?? div()
  }
}

/** The view of a page that leaves. */
export type LeavingView = Entity

/** The part of a context that makes a view. Herdr's types write `new` in a form TypeScript reads as a constructor. */
type ViewMaker = { new: (view: typeof LeavingPage, props: { draw: DrawAgain }) => LeavingView }

/** The part of a context that runs a task after the draw. gpui-kit releases a view from an event or a task. */
type AfterDraw = { timer: { after(ms: number, fn: () => void): unknown } }

/** Makes the view of each page a move leaves, and releases it once its page is gone from the pane. */
export class LeavingViews {
  private made: LeavingView[] = []
  /**
   * Draws the page on screen again. It reads the draw memory, so that memory must not hold it: QuickJS frees objects
   * that hold each other only in a collection, which pauses a draw.
   */
  private drawAgain: DrawAgain | null = null
  /** Draws the page the last move left, or null when that page goes at once. */
  last: LeavingView | null = null

  /** Takes the page on screen, which slides away unless it goes `isAtOnce`. */
  leave(cx: object, isAtOnce: boolean): void {
    const draw = isAtOnce ? null : this.drawAgain
    this.last = draw === null ? null : (cx as ViewMaker).new(LeavingPage, { draw })
    if (this.last !== null) this.made.push(this.last)
  }

  /** Takes a finished draw, which showed `shown`, and lets go of the views it has no page for. */
  drew(cx: AfterDraw, shown: Slide<LeavingView>, drawAgain: DrawAgain): void {
    this.drawAgain = drawAgain
    const isShown = (view: LeavingView) => shown.some(page => page.view === view)
    const gone = this.made.filter(view => !isShown(view))
    if (gone.length === 0) return
    this.made = this.made.filter(isShown)
    this.last = null
    cx.timer.after(0, () => gone.forEach(view => view.release()))
  }
}

/**
 * `paint` for a page that leaves. It changes only copies of what the last draw left and reports no sizes. `field` is
 * the text field open on the page, whose text it draws still, since the field closes or goes on without the page.
 */
export const leavingPaint = (paint: Paint, drawn: DrawMemory, field: OpenField | null): Paint => ({
  ...paint,
  now: Date.now(),
  heights: copied(drawn.heights),
  fades: copied(drawn.fades),
  boxes: copied(drawn.boxes),
  insets: copied(drawn.insets),
  reflow: copied(drawn.reflow),
  unseen: copied(drawn.unseen),
  sizeReport: () => () => {},
  input: rowId => (field?.rowId === rowId ? field.still() : null),
})

const stop = (_event: unknown, cx: Context): void => cx.stop_propagation()

/** Takes the presses and scrolls over the page that leaves. gpui-kit gives them to every page under the pointer. */
const coverEl = (): Element =>
  div()
    .id('leaving cover')
    .absolute()
    .inset_0()
    .on_mouse_down('left', stop)
    .on_mouse_up('left', stop)
    .on_scroll_wheel(stop)

/** The line down the leading edge of a page over another. It sits just outside the page, so none shows once a page rests. */
const edgeEl = (t: Theme): Element => div().absolute().top(0).bottom(0).left(-EDGE_LINE).w(EDGE_LINE).bg(t.border)

/** A page in the box that slides it across the pane. */
const slidingEl = (page: SlidingPage<LeavingView>, width: number, isOver: boolean, t: Theme): Element =>
  v_flex()
    .id(`page ${page.box}`)
    .absolute()
    .top(0)
    .left(leftOf(page, width))
    .size_full()
    .bg(t.background)
    .transition('left', { duration: SLIDE_MS, easing: 'ease-out' })
    .when(isOver, e => e.child(edgeEl(t)))

/** The pages a draw shows, from the lowest up, with `top` as what the page the person is on draws. */
export const pagesEl = (slide: Slide<LeavingView>, width: number, top: Element[], t: Theme): Element[] =>
  slide.map((page, at) => {
    const box = slidingEl(page, width, at > 0, t)
    return page.view === null ? box.children(top) : box.child(page.view).child(coverEl())
  })
