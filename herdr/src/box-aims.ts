import { HEIGHT_SPRING, springStep } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'

/**
 * A box's spring state at `at`, the draw that last set its target `to`, so a re-aim counts from where it really stands.
 */
export type SpringAim = { from: SpringState; at: number; to: number }

/** Where `aim` stands at `now`, and how fast it moves. */
export const aimNow = (aim: SpringAim, now: number): SpringState => springStep(aim.from, aim.to, now - aim.at)

/**
 * Re-aims a spring toward `to` in this draw at `now` from where it is, or at rest there when `last` is null. Targets
 * within `HEIGHT_SPRING.epsilon` keep the prior aim so tiny layout rounding differences do not restart waits.
 */
export function reAimSpring(last: SpringAim | null, to: number, now: number): SpringAim {
  if (last === null) return { from: { x: to, v: 0 }, at: now, to }

  return isSameAim(to, last.to) ? last : { from: aimNow(last, now), at: now, to }
}

/**
 * A box's aim: the height or width it springs to, undefined for one that takes its content's, since when, and where the
 * box stood then and how fast it moved, when known.
 */
type Aim = { to: number | undefined; at: number; drawnIn: number; from: SpringState | undefined }

/**
 * When each box the look springs took the size it springs to, by a name its reader gives it. Content that waits for its
 * box to be nearly open counts its wait from then, so a box that changes its aim while the content waits, as one that
 * grows taller once its content measures, puts the wait off from that draw. A change smaller than the spring's
 * `epsilon`, as from adding heights in another order, leaves the box where it is, so it keeps the aim. A box that changes
 * its aim while it springs goes on from where its spring has brought it.
 */
const isSameAim = (a: number | undefined, b: number | undefined): boolean =>
  a === undefined || b === undefined ? a === b : Math.abs(a - b) < HEIGHT_SPRING.epsilon

export class BoxAims {
  private aims = new Map<string, Aim>()
  private draw = 0

  /**
   * When the box `id`, which springs to `to` in the draw at `now`, took that aim. `start` is where a box with no aim
   * known to have sprung from stands as it takes this one. A box that takes its height at once stands there.
   */
  aimedAt(id: string, to: number | undefined, now: number, start?: SpringState, isAtOnce = false): number {
    const was = this.aims.get(id)
    const sprung =
      was?.from === undefined || was.to === undefined
        ? undefined
        : aimNow({ from: was.from, at: was.at, to: was.to }, now)
    const aim =
      was !== undefined && isSameAim(was.to, to)
        ? { ...was, drawnIn: this.draw }
        : { to, at: now, drawnIn: this.draw, from: isAtOnce && to !== undefined ? { x: to, v: 0 } : (sprung ?? start) }
    this.aims.set(id, aim)

    return aim.at
  }

  /** When the box `id` took the aim this draw gave it, or undefined if this draw has not aimed it yet. */
  at(id: string): number | undefined {
    const a = this.aims.get(id)

    return a !== undefined && a.drawnIn === this.draw ? a.at : undefined
  }

  /** Where the box `id` stood as it took the aim this draw gave it, and how fast it moved, when known. */
  fromOf(id: string): SpringState | undefined {
    const a = this.aims.get(id)

    return a !== undefined && a.drawnIn === this.draw ? a.from : undefined
  }

  /** Starts a draw. */
  begin(): void {
    this.draw += 1
  }

  /** Ends a draw, and forgets each box it did not aim, which a later draw starts anew. */
  drew(): void {
    for (const [id, a] of this.aims) if (a.drawnIn !== this.draw) this.aims.delete(id)
  }
}
