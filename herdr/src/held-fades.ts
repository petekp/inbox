import { easeOut } from './panel-steps'

/** An opacity fade as the look hands it to gpui-kit: the opacity it goes to and how long it takes. */
type Handed = { opacity: number; ms: number }

/** A fade by name: what the look handed gpui-kit, when that started (`since`) and the opacity it started from. */
type Held = { handed: Handed; waiting: (Handed & { at: number }) | null; drawnIn: number; since: number; from: number }

type Joined = { handed: Handed; drawnIn: number; name: string; since: number }

/** The opacity fade `h` shows at `now`, eased out from where it started, as gpui-kit draws it. */
const shownAt = (h: Held, now: number): number =>
  h.from + (h.handed.opacity - h.from) * easeOut(h.handed.ms > 0 ? Math.min(1, (now - h.since) / h.handed.ms) : 1)

/**
 * The fades the look draws, by name, held so that gpui-kit never gets a delay. gpui-kit starts a fade whose target
 * changes during its delay from where the fade would be with no delay, so a fade taken back before it starts would
 * show near its target. So a fade with a delay keeps its former target until the delay ends, and then starts.
 */
export class HeldFades {
  private held = new Map<string, Held>()
  private joined = new Map<string, Joined>()
  private draw = 0

  /** The fade to hand gpui-kit for `name` in the draw at `now`. Each element that shares a name gets the same fade. */
  fade(name: string, opacity: number, ms: number, delayMs: number, now: number): Handed {
    const was = this.held.get(name)
    const next = nextHeld(was, { opacity, ms }, delayMs, now)
    const isStarted = was === undefined || next.handed !== was.handed
    const from = was === undefined ? next.handed.opacity : isStarted ? shownAt(was, now) : was.from
    this.held.set(name, { ...next, drawnIn: this.draw, since: isStarted ? now : (was?.since ?? now), from })

    return next.handed
  }

  /**
   * The fade to hand the element `id` that takes the fade `name`, after `fade` in the same draw. gpui-kit draws a new
   * element at the opacity it is handed, so an element that shows nothing yet, one the look did not draw in the last
   * draw or one hidden by another fade, starts where this fade shows now, and in its next draw fades on for the rest of
   * the fade's time. So a connector across a box that opens while the block it fades with fades out shows with the
   * lines it joins.
   */
  join(id: string, name: string, now: number): Handed {
    const fade = this.held.get(name)
    if (!fade) throw new Error(`no fade named ${name} in this draw`)
    const was = this.joined.get(id)
    if (was?.drawnIn === this.draw) return was.handed
    const isHidden = was !== undefined && was.handed.opacity === 0 && now >= was.since + was.handed.ms
    const handed =
      !was || (was.name !== name && isHidden)
        ? { opacity: shownAt(fade, now), ms: 0 }
        : was.handed.opacity === fade.handed.opacity
          ? was.handed
          : { opacity: fade.handed.opacity, ms: Math.max(0, fade.since + fade.handed.ms - now) }
    const since = was && handed === was.handed ? was.since : now
    this.joined.set(id, { handed, drawnIn: this.draw, name, since })

    return handed
  }

  /** Ends a draw. Forgets each fade it did not draw, and gives when the next held fade starts, or null. */
  drew(): number | null {
    for (const [name, h] of this.held) if (h.drawnIn !== this.draw) this.held.delete(name)
    for (const [id, j] of this.joined) if (j.drawnIn !== this.draw) this.joined.delete(id)
    this.draw += 1
    const starts = [...this.held.values()].flatMap(h => (h.waiting ? [h.waiting.at] : []))

    return starts.length === 0 ? null : Math.min(...starts)
  }
}

function nextHeld(was: Held | undefined, to: Handed, delayMs: number, now: number): Pick<Held, 'handed' | 'waiting'> {
  if (!was) return { handed: to, waiting: null }
  if (to.opacity === was.handed.opacity) return { handed: was.handed, waiting: null }
  const waiting = was.waiting
  if (waiting && to.opacity === waiting.opacity)
    return now >= waiting.at ? { handed: { opacity: waiting.opacity, ms: waiting.ms }, waiting: null } : was
  if (delayMs <= 0) return { handed: to, waiting: null }

  return { handed: was.handed, waiting: { ...to, at: now + delayMs } }
}
