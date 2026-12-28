import { ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import type { Block } from './blocks'
import { NEXT_FRAME_MS } from './block-glide'

/**
 * A group heading's count that went: the count it last drew, and the draw it went in. `backAt` is the draw a count
 * came back in while this one still faded out, null until one does.
 */
export type CountLeft = { count: number; leftAt: number; backAt: number | null }

const endsAt = (c: CountLeft): number =>
  c.backAt === null ? c.leftAt + NEXT_FRAME_MS + LEAVE_FADE_MS : c.backAt + ENTER_FADE_MS

/**
 * The count a heading drew last, `was`, that its new form `b` drops, as when the group's last question closes, or that
 * still fades out. A count that comes back while it fades out fades back in, and one that comes later ends it.
 */
export function stepCountLeft(last: CountLeft | null, was: Block | undefined, b: Block, now: number): CountLeft | null {
  if (b.kind !== 'heading') return null
  const isLive = last !== null && now < endsAt(last)
  if (b.count !== null) return isLive ? { ...last, backAt: last.backAt ?? now } : null
  if (was?.kind === 'heading' && was.count !== null) return { count: was.count, leftAt: now, backAt: null }

  return isLive && last.backAt === null ? last : null
}

export const countLeftTimes = (c: CountLeft | null): number[] =>
  c === null ? [] : [c.leftAt + NEXT_FRAME_MS, endsAt(c)]

/**
 * The count a heading draws, `shown` or the one that left, with its fade: out over `LEAVE_FADE_MS` from the draw after
 * it went, and back in over `ENTER_FADE_MS` when it returns as it fades. Null when there is none.
 */
export function countFade(
  shown: number | null,
  left: CountLeft | null,
  now: number,
): { count: number; opacity: number; duration: number } | null {
  const count = shown ?? left?.count ?? null
  if (count === null) return null
  const isGoing = shown === null && left !== null
  const isBack = shown !== null && left?.backAt != null
  if (isGoing) return { count, opacity: now === left.leftAt ? 1 : 0, duration: LEAVE_FADE_MS }

  return { count, opacity: 1, duration: isBack ? ENTER_FADE_MS : 0 }
}
