import { LINE_PT } from '../../core/view/layout'
import { HELD_STEP_LINES } from '../../core/view/projects-page'
import { isOpenRow } from './blocks'
import type { RowBlock } from './blocks'
import type { Sizes } from './heights'

/** A source in the lines it draws: the words `above` its last line, or null when it has one line, and the last line's. */
type SourceLines = { above: string | null; last: string }

const wholeKey = (id: string): string => `whole source ${id}`
const startKey = (id: string, start: string): string => `source start "${start}" ${id}`

/** Each start of `source` that ends with one of its words, longest first, without the whole of it. */
function startsOf(source: string): string[] {
  const words = source.split(' ')

  return words.slice(1).map((_, n) => words.slice(0, words.length - 1 - n).join(' '))
}

/** Whether a measured `height` fits `lines` lines, with half a px for rounding. */
const fitsIn = (height: number, lines: number): boolean => height <= lines * LINE_PT + 0.5

/** Whether the look has measured every start of a row's source at the width it measured the whole source. */
function areStartsMeasured(r: RowBlock, source: string, sizes: Sizes): boolean {
  const width = sizes.widthOf(wholeKey(r.id))

  return width !== undefined && startsOf(source).every(start => sizes.widthOf(startKey(r.id, start)) === width)
}

/**
 * The lines a row's source wraps to, as the look measures its copies, or null before it has measured them. A closed row
 * keeps to `HELD_STEP_LINES`, so its last line holds the rest, to be cut there. An open row takes every line, and
 * only its last one shares its room with what the row came from, so opening moves none of the others.
 */
export const sourceLinesOf = (r: RowBlock, source: string, sizes: Sizes): SourceLines | null =>
  sizes.once(`source ${isOpenRow(r)} ${r.id} ${source}`, () => {
    const whole = sizes.get(wholeKey(r.id))
    if (whole === undefined) return null
    if (fitsIn(whole, 1)) return { above: null, last: source }
    if (!areStartsMeasured(r, source, sizes)) return null
    const lines = Math.round(whole / LINE_PT)
    const linesAbove = (isOpenRow(r) ? lines : Math.min(lines, HELD_STEP_LINES)) - 1
    const above = startsOf(source).find(start => fitsIn(sizes.get(startKey(r.id, start)) ?? Infinity, linesAbove))

    return above === undefined ? { above: null, last: source } : { above, last: source.slice(above.length + 1) }
  })

/** The copies of a row's source the look draws hidden to measure: the whole, and each start of one that wraps. */
export function sourceCopiesOf(r: RowBlock, source: string, sizes: Sizes): { key: string; text: string }[] {
  const whole = sizes.get(wholeKey(r.id))
  const isStartDrawn = whole !== undefined && !fitsIn(whole, 1) && !areStartsMeasured(r, source, sizes)
  const starts = isStartDrawn ? startsOf(source).map(start => ({ key: startKey(r.id, start), text: start })) : []

  return [{ key: wholeKey(r.id), text: source }, ...starts]
}
