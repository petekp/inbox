import type { Context, Element, Entity, ViewClass } from 'gpui-kit'
import { RowView } from './paint-row-view'

/** gpui-kit's types declare `cx.new` as a constructor of the context, though it is a method. */
type MakesViews = { new: (Class: ViewClass, props: unknown) => Entity }
const newView = (cx: Context, Class: ViewClass, props: unknown): Entity =>
  (cx as unknown as MakesViews).new(Class, props)

/**
 * The view of each row. Herdr ends the app when a mod makes a view while all mods together hold 10,000 objects, so a
 * view goes once neither the pane on screen nor the page to come shows it, even when Herdr draws nothing for hours.
 */
export class RowViews {
  private readonly views = new Map<string, Entity>()
  /** The rows the pane on screen shows. */
  private onScreen: ReadonlySet<string> = new Set()
  /** The views of rows that got a new one since the pane was last drawn, which it may still show. */
  private replaced: Entity[] = []
  private offScreen: Entity[] = []

  constructor(private readonly drawRow: (key: string) => Element) {}

  get(key: string): Entity | undefined {
    return this.views.get(key)
  }

  /** Has Herdr draw the row anew, in a new view when `isReplaced` or when it has none. */
  drawAnew(key: string, isReplaced: boolean, cx: Context): void {
    const kept = this.views.get(key)
    if (kept && !isReplaced) return cx.notify(kept)
    this.views.set(key, newView(cx, RowView, { draw: () => this.drawRow(key) }))
    if (kept) this.replaced.push(kept)
  }

  /** The pane was drawn with the views of the rows `keys`. */
  paneDrew(keys: Iterable<string>): void {
    this.onScreen = new Set(keys)
    this.offScreen.push(...this.replaced.splice(0))
  }

  /** Lets go of the views that neither the pane on screen nor `page` shows. Gives the keys of the rows now without one. */
  releaseUnshown(page: ReadonlyMap<string, unknown>): string[] {
    for (const view of this.offScreen.splice(0)) view.release()
    const gone = [...this.views].filter(([key]) => !page.has(key) && !this.onScreen.has(key))
    for (const [key, view] of gone) {
      this.views.delete(key)
      view.release()
    }
    return gone.map(([key]) => key)
  }
}
