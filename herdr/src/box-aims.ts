import { HEIGHT_SPRING } from '../../core/view/springs'

/** A box's aim: the height or width it springs to, undefined for one that takes its content's, and since when. */
type Aim = { to: number | undefined; at: number; drawnIn: number }

/**
 * When each box the look springs took the size it springs to, by a name its reader gives it. Content that waits for its
 * box to be nearly open counts its wait from then, so a box that changes its aim while the content waits, as one that
 * grows taller once its content measures, puts the wait off from that draw. A change smaller than the spring's
 * `epsilon`, as from adding heights in another order, leaves the box where it is, so it keeps the aim.
 */
const isSameAim = (a: number | undefined, b: number | undefined): boolean =>
  a === undefined || b === undefined ? a === b : Math.abs(a - b) < HEIGHT_SPRING.epsilon

export class BoxAims {
  private aims = new Map<string, Aim>()
  private draw = 0

  /** When the box `id`, which springs to `to` in the draw at `now`, took that aim. */
  aimedAt(id: string, to: number | undefined, now: number): number {
    const was = this.aims.get(id)
    const aim =
      was !== undefined && isSameAim(was.to, to) ? { ...was, drawnIn: this.draw } : { to, at: now, drawnIn: this.draw }
    this.aims.set(id, aim)

    return aim.at
  }

  /** When the box `id` took the aim this draw gave it, or undefined if this draw has not aimed it yet. */
  at(id: string): number | undefined {
    const a = this.aims.get(id)

    return a !== undefined && a.drawnIn === this.draw ? a.at : undefined
  }

  /** Ends a draw, and forgets each box it did not aim, which a later draw starts anew. */
  drew(): void {
    for (const [id, a] of this.aims) if (a.drawnIn !== this.draw) this.aims.delete(id)
    this.draw += 1
  }
}
