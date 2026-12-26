import { blockText } from './block-text'
import type { Block } from './blocks'
import type { RowMotion } from './block-motion'
import { restId } from './heights'
import type { Sizes } from './heights'
import { aimSpace, spaceFadesAt } from './panel-space'
import { trackedTimes } from './tracked-times'
import type { Tracked, Tracks } from './tracks'

/** The measured heights and widths a block's step read, by key. */
type SizeReads = { heights: ReadonlyMap<string, number | undefined>; widths: ReadonlyMap<string, number | undefined> }

/**
 * A block whose step gave back the track it was given, with none of its times still to come. Its next step gives the
 * same track and motion again, unless its block or a size it read changes, or its space starts anew (`withSpaceOf`).
 */
export type RestingRow = { reads: SizeReads; tracked: Tracked; motion: RowMotion }

/** `sizes`, noting each size read since the last `start`. */
export function notedSizes(sizes: Sizes): { sizes: Sizes; start: () => void; reads: () => SizeReads } {
  let heights = new Map<string, number | undefined>()
  let widths = new Map<string, number | undefined>()

  return {
    sizes: {
      get: key => {
        const height = sizes.get(key)
        heights.set(key, height)
        return height
      },
      widthOf: key => {
        const width = sizes.widthOf(key)
        widths.set(key, width)
        return width
      },
      once: (_, work) => work(),
    },
    start: () => {
      heights = new Map()
      widths = new Map()
    },
    reads: () => ({ heights, widths }),
  }
}

/** Reads every size again, since `Heights` forgets a size no draw reads. */
function hasSameSizes(reads: SizeReads, sizes: Sizes): boolean {
  let isSame = true
  for (const [key, height] of reads.heights) if (sizes.get(key) !== height) isSame = false
  for (const [key, width] of reads.widths) if (sizes.widthOf(key) !== width) isSame = false

  return isSame
}

const isSameForm = (a: Block, b: Block): boolean => a === b || blockText(a) === blockText(b)

/**
 * `row` with the space under its title as a draw at `now` gives it. A page that still takes its heights keeps no
 * spring for that space, so each of its draws, and the first draw after them, sets the space at rest at its height.
 */
function withSpaceOf(row: RestingRow, isPageForming: boolean, now: number): RestingRow {
  const { restSpace, block } = row.tracked
  const isSpaceKept = restSpace !== null && !isPageForming
  if (isSpaceKept) return row
  const space = aimSpace(null, row.reads.heights.get(restId(block.id)) ?? 0, now)
  const spaceNext = isPageForming ? null : space
  const tracked = restSpace === spaceNext ? row.tracked : { ...row.tracked, restSpace: spaceNext }

  return { ...row, tracked, motion: { ...row.motion, restFadesAt: spaceFadesAt(space) } }
}

/** The blocks that were at rest in the last draw and that nothing has changed since, by id, as a draw at `now` steps them. */
export function stillResting(
  blocks: readonly Block[],
  was: Tracks,
  moved: ReadonlySet<string>,
  sizes: Sizes,
  isPageForming: boolean,
  now: number,
): ReadonlyMap<string, RestingRow> {
  const resting = new Map<string, RestingRow>()
  for (const b of blocks) {
    const row = was.resting.get(b.id)
    const isAsKept = row !== undefined && was.rows.get(b.id) === row.tracked
    if (!isAsKept || moved.has(b.id)) continue
    if (isSameForm(b, row.tracked.block) && hasSameSizes(row.reads, sizes))
      resting.set(b.id, withSpaceOf(row, isPageForming, now))
  }

  return resting
}

function isSameTrack(a: Tracked, b: Tracked): boolean {
  for (const key in a) if (key !== 'block' && a[key as keyof Tracked] !== b[key as keyof Tracked]) return false

  return true
}

/** The block as a resting row, or null while its next step could differ from this one. */
export function restingRow(
  last: Tracked | undefined,
  tracked: Tracked,
  motion: RowMotion,
  reads: SizeReads,
  now: number,
): RestingRow | null {
  const isSettled =
    last !== undefined &&
    tracked.reshapedFrom === null &&
    isSameTrack(tracked, last) &&
    trackedTimes(tracked).every(at => at <= now)

  return isSettled && isSameForm(last.block, tracked.block) ? { reads, tracked, motion } : null
}
