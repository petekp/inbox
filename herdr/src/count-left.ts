import { ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import type { Block } from './blocks'
import { NEXT_FRAME_MS } from './block-glide'

/**
 * A count a block drew that went: the count it last drew and the draw it went in. `backAt` is the draw a count came
 * back in while this one still faded out, null until one does.
 */
export type CountLeft = { count: number; leftAt: number; backAt: number | null }

const endsAt = (c: CountLeft): number =>
  c.backAt === null ? c.leftAt + NEXT_FRAME_MS + LEAVE_FADE_MS : c.backAt + ENTER_FADE_MS

/**
 * The count a block draws that fades as it goes: a group heading's count, or the count of rows a folded Status line
 * hides. Null for a block that draws none, and undefined for a kind that never does.
 */
function countOf(b: Block): number | null | undefined {
  if (b.kind === 'heading') return b.count
  if (b.kind === 'status') return b.fold?.isFolded === true ? b.fold.count : null

  return undefined
}

/**
 * The count a block drew last, `was`, that its new form `b` drops, or that still fades out: a group heading's, as when
 * the group's last question closes, or a Status line's fold count, as when the line unfolds. A count that comes back
 * while it fades out fades back in, and one that comes later ends it.
 */
export function stepCountLeft(last: CountLeft | null, was: Block | undefined, b: Block, now: number): CountLeft | null {
  const count = countOf(b)
  if (count === undefined) return null
  const isLive = last !== null && now < endsAt(last)
  if (count !== null) return isLive ? { ...last, backAt: last.backAt ?? now } : null
  const wasCount = was?.kind === b.kind ? countOf(was) : null
  if (wasCount != null) return { count: wasCount, leftAt: now, backAt: null }

  return isLive && last.backAt === null ? last : null
}

export const countLeftTimes = (c: CountLeft | null): number[] =>
  c === null ? [] : [c.leftAt + NEXT_FRAME_MS, endsAt(c)]

/**
 * The count a block draws, `shown` or the one that left, with its fade: out over `LEAVE_FADE_MS` from the draw after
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

  return {
    count,
    opacity: isGoing && now !== left.leftAt ? 0 : 1,
    duration: isGoing ? LEAVE_FADE_MS : isBack ? ENTER_FADE_MS : 0,
  }
}
