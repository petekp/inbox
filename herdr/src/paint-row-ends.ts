import type { Context, Entity } from 'gpui-kit'
import type { PageRow } from './paint-steps'

/** Has Herdr draw a row anew once a button's time on it ends. A hidden pane may get no page by then. */
export class RowEnds {
  /** When each row with a timed button is set to be drawn again. */
  private readonly ends = new Map<string, number>()

  /** Sets the draw at the end of `row`'s time. `view` gives the view that shows the row by then. */
  set({ key, endsAt }: PageRow, view: () => Entity | undefined, cx: Context): void {
    if (endsAt === undefined || endsAt <= Date.now() || this.ends.get(key) === endsAt) return
    const drawAnew = (own: Context) => {
      if (this.ends.get(key) === endsAt) this.ends.delete(key)
      const shown = view()
      if (shown) own.notify(shown)
    }
    try {
      cx.timer.after(endsAt - Date.now(), drawAnew)
      this.ends.set(key, endsAt)
    } catch {
      // Herdr refuses a timer once too many calls wait. The next page sets it, or draws the row anew.
    }
  }
}
