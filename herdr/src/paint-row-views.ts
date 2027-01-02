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
  /** The views of rows that got a new one, which the pane may still show. */
  private replaced: Entity[] = []

  constructor(private readonly drawRow: (key: string) => Element) {}

  get(key: string): Entity | undefined {
    return this.views.get(key)
  }

  /** Has Herdr draw the row anew, in a new view when `isReplaced` or when it has none. */
  drawAnew(key: string, isReplaced: boolean, cx: Context): void {
    const kept = this.views.get(key)
    if (kept && !isReplaced) return cx.notify(kept)
    if (kept) this.replaced.push(kept)
    this.views.set(key, newView(cx, RowView, { draw: () => this.drawRow(key) }))
  }

  /** Lets go of the replaced views, once the pane on screen shows the new ones. */
  releaseReplaced(): void {
    for (const view of this.replaced.splice(0)) view.release()
  }

  /** Lets go of the views of every row that `isShown` is false for. Gives their keys. */
  releaseUnless(isShown: (key: string) => boolean): string[] {
    const gone = [...this.views].filter(([key]) => !isShown(key))
    for (const [key, view] of gone) {
      this.views.delete(key)
      view.release()
    }
    return gone.map(([key]) => key)
  }
}
