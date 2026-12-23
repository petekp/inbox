import { blockText } from './block-text'
import type { Block } from './blocks'
import type { RowMotion } from './block-motion'
import type { Sizes } from './heights'
import { trackedTimes } from './tracked-times'
import type { Tracked, Tracks } from './tracks'

/** The measured heights and widths a block's step read, by key. */
type SizeReads = { heights: ReadonlyMap<string, number | undefined>; widths: ReadonlyMap<string, number | undefined> }

/**
 * A block whose step gave back the track it was given, with none of its times still to come. Its next step gives the
 * same track and motion again, unless its block or a size it read changes. `text` is its block as JSON.
 */
export type RestingRow = { text: string; reads: SizeReads; tracked: Tracked; motion: RowMotion }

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

/** The blocks that were at rest in the last draw and that nothing has changed since, by id. */
export function stillResting(
  blocks: readonly Block[],
  was: Tracks,
  moved: ReadonlySet<string>,
  sizes: Sizes,
): ReadonlyMap<string, RestingRow> {
  const resting = new Map<string, RestingRow>()
  for (const b of blocks) {
    const row = was.resting.get(b.id)
    const isAsKept = row !== undefined && was.rows.get(b.id) === row.tracked
    if (!isAsKept || moved.has(b.id)) continue
    const isSameBlock = blockText(b) === row.text
    if (isSameBlock && hasSameSizes(row.reads, sizes)) resting.set(b.id, row)
  }

  return resting
}

const isSameTrack = (a: Tracked, b: Tracked): boolean =>
  Object.entries(a).every(([key, value]) => key === 'block' || value === b[key as keyof Tracked])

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
  if (!isSettled) return null
  const text = blockText(tracked.block)

  return blockText(last.block) === text ? { text, reads, tracked, motion } : null
}
