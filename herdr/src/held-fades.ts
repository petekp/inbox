import { NEXT_FRAME_MS } from './block-glide'
import { eased } from '../../core/view/easing'
import { FAINT_OPACITY } from '../../core/view/row-motion'

/** An opacity fade as the look hands it to gpui-kit: the opacity it goes to, how long it takes, and whether it eases in. */
export type Handed = { opacity: number; ms: number; isEasedIn?: true }

/** A fade that waits to start, and when it starts. */
type Waiting = Handed & { at: number }

/**
 * A fade by name: what the look handed gpui-kit, when that started (`since`), the opacity it started from, and whether
 * it stopped where it showed.
 */
type Held = {
  handed: Handed
  waiting: Waiting | null
  drawnIn: number
  since: number
  from: number
  isStopped: boolean
}

/**
 * What the look handed an element named by its id: the fade it took, or null for one drawn at a set opacity, whether
 * it started where that fade showed, so it fades on for the rest of the fade's time, and whether it goes by following
 * the fade of the stroke it joins (`HeldFades.goes`).
 */
type Joined = {
  handed: Handed
  drawnIn: number
  name: string | null
  since: number
  isJoinedMidway: boolean
  isFollowing: boolean
  shownAt: (now: number) => number
}

/** The opacity fade `h` shows at `now`, eased from where it started, as gpui-kit draws it. */
const shownAt = (h: Held, now: number): number => easedFrom(h.from, h.handed, h.since, now)

/**
 * The fades the look draws, by name, held so that gpui-kit never gets a delay. gpui-kit starts a fade whose target
 * changes during its delay from where the fade would be with no delay, so a fade taken back before it starts would
 * show near its target. So a fade that waits keeps its former target until its start, and then starts. A later draw
 * that asks the same target can only put that start off, never bring it sooner.
 */
export class HeldFades {
  private held = new Map<string, Held>()
  private joined = new Map<string, Joined>()
  private draw = 0
  private nextDrawAt: number | null = null

  /**
   * The fade to hand gpui-kit for `name` in the draw at `now`. Each element that shares a name gets the same fade. A
   * fade waits until `startsAt`, which each caller sets from when what it waits for opens, as its box. A fade
   * `isStopped` holds where it shows in the first draw that stops it, until a draw stops it no more, and then fades on
   * from there once that draw's `startsAt` has come. A fade stopped in its wait holds what it shows and keeps its wait,
   * so it starts no sooner than it would have. A fade `isEasedIn` eases in, and any other eases out. gpui-kit starts a
   * fade that eases in partway along its curve when it takes over a fade still running, so one that would take over a
   * running fade holds where that fade shows for a frame and then starts.
   */
  fade(
    name: string,
    opacity: number,
    ms: number,
    startsAt: number,
    now: number,
    isStopped = false,
    isEasedIn = false,
  ): Handed {
    const was = this.held.get(name)
    if (isStopped) {
      const isWaiting = was?.waiting != null && now < was.waiting.at
      const at = was === undefined ? opacity : shownAt(was, now)
      const held =
        was !== undefined && (was.isStopped || isWaiting)
          ? was
          : { handed: { opacity: at, ms: 0 }, waiting: null, since: now, from: at }
      this.held.set(name, { ...held, drawnIn: this.draw, isStopped: true })
      return held.handed
    }
    const asked = nextHeld(was, isEasedIn ? { opacity, ms, isEasedIn } : { opacity, ms }, startsAt, now)
    const isInterrupting = was !== undefined && asked.handed !== was.handed && now < was.since + was.handed.ms
    const next =
      isEasedIn && isInterrupting
        ? {
            handed: { opacity: shownAt(was, now), ms: 0 },
            waiting: { opacity, ms, isEasedIn, at: now + NEXT_FRAME_MS },
          }
        : asked
    const isStarted = was === undefined || next.handed !== was.handed
    const from = was === undefined ? next.handed.opacity : isStarted ? shownAt(was, now) : was.from
    const since = isStarted ? now : (was?.since ?? now)
    this.held.set(name, { ...next, drawnIn: this.draw, since, from, isStopped: false })

    return next.handed
  }

  /** Whether every fade but those named in `except` has ended by `now`, with none that waits or is stopped. */
  isAtRest(now: number, except: readonly string[]): boolean {
    const isOver = ({ since, handed }: Held | Joined, shown: number) =>
      now >= since + handed.ms || shown === handed.opacity
    const isHeldOver = (h: Held) => h.waiting === null && !h.isStopped && isOver(h, shownAt(h, now))

    return (
      [...this.held].every(([name, h]) => except.includes(name) || isHeldOver(h)) &&
      [...this.joined.values()].every(j => isOver(j, j.shownAt(now)))
    )
  }

  /** The opacity the fade named `name` shows at `now`, or null for a fade the last draws did not draw. */
  shownOf(name: string, now: number): number | null {
    const h = this.held.get(name)

    return h === undefined ? null : shownAt(h, now)
  }

  /**
   * Whether the fade named `name` shows more than `above` at `now`. While one that fades out does, the look draws
   * again once it has ended, however late the draw that started it came.
   */
  isSeen(name: string, now: number, above = FAINT_OPACITY): boolean {
    const h = this.held.get(name)
    if (h === undefined || shownAt(h, now) <= above) return false
    if (h.handed.opacity === 0) this.drawAgainAt(h.since + h.handed.ms)

    return true
  }

  private drawAgainAt(at: number): void {
    this.nextDrawAt = Math.min(this.nextDrawAt ?? Infinity, at)
  }

  /** The opacity the element `id` shows at `now`, or null for an element the last draws did not draw. */
  elementShownOf(id: string, now: number): number | null {
    return this.joined.get(id)?.shownAt(now) ?? null
  }

  /** The fade the element `id` was handed in this draw, or null for an element it did not draw. */
  elementHandedOf(id: string): Handed | null {
    const j = this.joined.get(id)

    return j?.drawnIn === this.draw ? j.handed : null
  }

  /** The opacity the fade named `name` was handed in this draw, or null for a fade it did not draw. */
  handedOf(name: string): number | null {
    const h = this.held.get(name)

    return h?.drawnIn === this.draw ? h.handed.opacity : null
  }

  /**
   * The fade to hand the element `id` that takes the fade `name`, after `fade` in the same draw. gpui-kit draws a new
   * element at the opacity it is handed, so an element that shows nothing yet, one the look did not draw in the last
   * draw or one hidden by another fade, starts where this fade shows now, and in the next draw, which `drew` asks for,
   * fades on for the rest of the fade's time, counted from no later than a frame after it joined. So a late next draw
   * does not squeeze the fade into one frame, and a connector across a box that opens while the block it fades with fades
   * out shows with the lines it joins. Any other element takes the fade as it is.
   */
  join(id: string, name: string, now: number): Handed {
    const fade = this.held.get(name)
    if (!fade) throw new Error(`no fade named ${name} in this draw`)
    const was = this.joined.get(id)
    if (was?.drawnIn === this.draw) return was.handed
    const isHidden = was !== undefined && was.handed.opacity === 0 && now >= was.since + was.handed.ms
    const isNew = !was || (was.name !== name && isHidden)
    const isMidway = isNew || (was.isJoinedMidway && was.name === name)
    const handed = isNew
      ? { opacity: shownAt(fade, now), ms: 0 }
      : !isMidway
        ? fade.handed
        : was.handed.opacity === fade.handed.opacity
          ? was.handed
          : { ...fade.handed, ms: midwayMs(fade, was.since, now) }
    const since = was && handed === was.handed ? was.since : now
    const from = was?.shownAt(now) ?? handed.opacity
    const isKept = was !== undefined && handed === was.handed
    const isOnFade = handed === fade.handed && was?.name === name
    const shown = isKept
      ? was.shownAt
      : isOnFade
        ? (t: number) => shownAt(fade, t)
        : (t: number) => easedFrom(from, handed, since, t)
    this.joined.set(id, {
      handed,
      drawnIn: this.draw,
      name,
      since,
      isJoinedMidway: isMidway,
      isFollowing: false,
      shownAt: shown,
    })
    if (isNew && handed.opacity !== fade.handed.opacity) this.drawAgainAt(now + NEXT_FRAME_MS)

    return handed
  }

  /**
   * The fade to hand the element `id` drawn at a set `opacity` in this draw: none, unless it followed a fade in the last
   * draw and shows another opacity. Then it fades from where it shows to `opacity` at that fade's pace, as a connector
   * that stops fading with a block, since it now joins blocks that stay, comes back from where it shows.
   */
  still(id: string, opacity: number, now: number): Handed {
    const was = this.joined.get(id)
    if (was?.drawnIn === this.draw) return was.handed
    const isEasing = was !== undefined && was.handed.opacity === opacity && now < was.since + was.handed.ms
    const shown = was?.shownAt(now) ?? opacity
    const wasFading = was !== undefined && (was.name !== null || isEasing)
    const handed = isEasing
      ? was.handed
      : wasFading && shown !== opacity
        ? { opacity, ms: Math.max(was.handed.ms, NEXT_FRAME_MS) }
        : { opacity, ms: 0 }
    const since = isEasing ? was.since : now
    const from = handed.ms > 0 && !isEasing ? shown : (was?.shownAt(since) ?? opacity)
    const eased = (t: number) => easedFrom(from, handed, since, t)
    this.joined.set(id, {
      handed,
      drawnIn: this.draw,
      name: null,
      since,
      isJoinedMidway: false,
      isFollowing: false,
      shownAt: eased,
    })

    return handed
  }

  /**
   * The fade to hand the element `id` whose line goes once a hold ends, or null for an element the last draw did not
   * draw, which takes the fade it would take otherwise. One that followed a fade in the last draw, or still eases, fades
   * on to no opacity from where it shows. One at rest keeps the opacity it was handed, so it never fades back in, unless
   * it `takes` the fade it would take otherwise, which hands it that fade: then it follows that fade in each later draw
   * while the fade goes no higher than it shows, and holds where it shows once the fade would rise.
   */
  goes(id: string, now: number, takes?: () => Handed): Handed | null {
    const was = this.joined.get(id)
    if (was === undefined) return null
    if (was.drawnIn === this.draw) return was.handed
    const isAtRest = was.name === null && now >= was.since + was.handed.ms
    const isGoing = was.name === null && was.handed.opacity === 0
    const mayFollow = was.isFollowing || (isAtRest && !isGoing)
    if (mayFollow && takes !== undefined) {
      const shownNow = was.shownAt(now)
      const taken = takes()
      const followed = this.joined.get(id)
      if (taken.opacity <= shownNow && followed !== undefined) {
        this.joined.set(id, { ...followed, isFollowing: true })
        return taken
      }
      this.joined.set(id, was)
      if (was.isFollowing) return this.still(id, shownNow, now)
    }
    if (isAtRest || isGoing) return this.still(id, was.handed.opacity, now)
    const from = was.shownAt(now)
    const handed = { opacity: 0, ms: from === 0 ? 0 : Math.max(was.handed.ms, NEXT_FRAME_MS) }
    const shown = (t: number) => easedFrom(from, handed, now, t)
    this.joined.set(id, {
      handed,
      drawnIn: this.draw,
      name: null,
      since: now,
      isJoinedMidway: false,
      isFollowing: false,
      shownAt: shown,
    })

    return handed
  }

  /** Starts a draw. Herdr can draw a page again after `drew`, and that page's fades are then handed out as they were. */
  begin(): void {
    this.draw += 1
  }

  /**
   * Ends a draw. Forgets each fade and element it did not draw, and gives when the next draw is due, or null: when a
   * held fade starts, the frame after an element joined a fade midway, or once a fade `isSeen` to go has ended. A
   * stopped fade starts no sooner than its stop ends, which the look's motion schedules.
   */
  drew(): number | null {
    for (const [name, h] of this.held) if (h.drawnIn !== this.draw) this.held.delete(name)
    for (const [id, j] of this.joined) if (j.drawnIn !== this.draw) this.joined.delete(id)
    const starts = [...this.held.values()].flatMap(h => (h.waiting && !h.isStopped ? [h.waiting.at] : []))
    if (this.nextDrawAt !== null) starts.push(this.nextDrawAt)
    this.nextDrawAt = null

    return starts.length === 0 ? null : Math.min(...starts)
  }
}

/**
 * How long an element that joined `fade` midway, drawn new at `joinedAt`, takes to fade on from where it shows in the
 * draw at `now`: the rest of the fade's time, and no less than it would have had in the draw a frame after it joined.
 * A busy app can draw that next draw late, and a fade squeezed into what is left would drop in one frame.
 */
const midwayMs = (fade: Held, joinedAt: number, now: number): number =>
  Math.min(fade.handed.ms, Math.max(0, fade.since + fade.handed.ms - Math.min(now, joinedAt + NEXT_FRAME_MS)))

/** The opacity an element handed `to` at `since`, from `from`, shows at `now`, eased as gpui-kit draws it. */
const easedFrom = (from: number, to: Handed, since: number, now: number): number =>
  from + (to.opacity - from) * eased(to.ms > 0 ? Math.min(1, (now - since) / to.ms) : 1, to.isEasedIn)

/**
 * The fade a draw hands gpui-kit after `was`, asked to go to `to` from `startsAt`. A wait for the same target starts
 * at the latest time any draw asked, so a draw that sees what the fade waits for open later, as the box an entering
 * block's content waits for when it grows taller before the content shows, puts the start off, and none brings it
 * sooner.
 */
function nextHeld(was: Held | undefined, to: Handed, startsAt: number, now: number): Pick<Held, 'handed' | 'waiting'> {
  if (!was) return { handed: to, waiting: null }
  if (to.opacity === was.handed.opacity) return { handed: was.handed, waiting: null }
  const waiting = was.waiting
  const at = waiting && to.opacity === waiting.opacity ? Math.max(waiting.at, startsAt) : startsAt
  if (now >= at) return { handed: to, waiting: null }

  return { handed: was.handed, waiting: { ...to, at } }
}
