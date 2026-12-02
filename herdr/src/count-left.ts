import { ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import type { TextLevel } from '../../core/view/status-page-parts'
import type { Block } from './blocks'
import { NEXT_FRAME_MS } from './block-glide'

/** A Status line's fold that went, as when the rows it held move away: whether it showed open, and its level. */
type FoldLeft = { isOpen: boolean; level: TextLevel }

/**
 * A count a block drew that went: the count it last drew, null for an open fold that went, and the draw it went in.
 * `fold` is the fold that went with it, drawn without clicks while it fades, and null while the line still draws its
 * fold. `backAt` is the draw a count came back in while this one still faded out, null until one does.
 */
export type CountLeft = { count: number | null; fold: FoldLeft | null; leftAt: number; backAt: number | null }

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

/** The fold the Status line `was` drew that its new form `b` drops. */
const foldLeftOf = (was: Block | undefined, b: Block): FoldLeft | null =>
  b.kind === 'status' && b.fold === undefined && was?.kind === 'status' && was.fold !== undefined
    ? { isOpen: !was.fold.isFolded, level: was.fold.level }
    : null

/**
 * The count a block drew last, `was`, that its new form `b` drops, or that still fades out: a group heading's, as when
 * the group's last question closes, or a Status line's fold count, as when the line unfolds. A Status line's fold that
 * goes, as when the rows it held move away, fades out with its count. A count that comes back while it fades out fades
 * back in, and one that comes later ends it. A fold that comes back ends the one that went.
 */
export function stepCountLeft(last: CountLeft | null, was: Block | undefined, b: Block, now: number): CountLeft | null {
  const count = countOf(b)
  if (count === undefined) return null
  const isLive = last !== null && now < endsAt(last)
  const fading = isLive && last.backAt === null ? last : null
  const fold = foldLeftOf(was, b)
  const wasCount = was?.kind === b.kind ? countOf(was) : null
  if (fold) return { count: wasCount ?? fading?.count ?? null, fold, leftAt: now, backAt: null }
  if (b.kind === 'status' && b.fold !== undefined && last?.fold != null) return null
  if (count !== null) return isLive ? { ...last, backAt: last.backAt ?? now } : null
  if (wasCount != null) return { count: wasCount, fold: null, leftAt: now, backAt: null }

  return fading
}

export const countLeftTimes = (c: CountLeft | null): number[] =>
  c === null ? [] : [c.leftAt + NEXT_FRAME_MS, endsAt(c)]

/** How a count or fold that went fades: out over `LEAVE_FADE_MS` from the draw after it went. */
export const leaveFade = (left: CountLeft, now: number) => ({
  opacity: now !== left.leftAt ? 0 : 1,
  duration: LEAVE_FADE_MS,
})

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
  if (isGoing) return { count, ...leaveFade(left, now) }

  return { count, opacity: 1, duration: isBack ? ENTER_FADE_MS : 0 }
}
