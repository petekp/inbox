import { nameWords } from '../domain/status-limits'
import { STATUS_TEXT_LINES } from './status-page'
import { STALL_GAP } from './status-page-parts'

/** Where a row's stall word sits: after the name's last word, or alone on the line below the name. */
type StallPlace = 'after-name' | 'own-line'

/**
 * A row's name line as a look draws it. Each of `words` and `stallWords` is drawn whole, and a line breaks only between
 * them. A number and its unit, as "100 ms", are one word. With the stall word `after-name`, the last of `words`,
 * `STALL_GAP` and the stall word are one run that never breaks. With it on its `own-line`, the stall word starts the
 * line after the name, as `stallWords`: the whole stall word, or its words when it alone is wider than the column.
 */
export type NameLine = { words: string[]; place: StallPlace; stallWords: string[] }

/**
 * How a look measures a name line: the column's `width`, the width of a run of text that never breaks, in the same
 * unit, and how many lines a name line wraps to.
 */
export type NameLineMeasure = {
  width: number
  textWidth: (text: string) => number
  lineCount: (line: NameLine) => number
}

/** The runs of `line` that never break, in order, with `stall` the stall word, or null for a row with none. */
export function nameLineRuns(line: NameLine, stall: string | null): string[] {
  const last = line.words.at(-1) ?? ''

  if (stall === null) return line.words
  return line.place === 'after-name'
    ? [...line.words.slice(0, -1), `${last}${STALL_GAP}${stall}`]
    : [...line.words, ...line.stallWords]
}

/**
 * A row's name and its stall word, or null for a row with none, as one name line. The name shows as many words as fit, whole or cut at a word with an
 * ellipsis, so that no run is wider than the column and the line takes at most `STATUS_TEXT_LINES` lines. At each cut,
 * the stall word takes its own line when that needs no more lines, so the name does not break early to stay beside it.
 * Else it stays after the name's last word when it fits there. When no cut fits, the name keeps its first word and the
 * stall word takes its own line.
 */
export function nameBeforeStall(name: string, stall: string | null, measure: NameLineMeasure): NameLine {
  const words = nameWords(name)
  const stallWords = stall === null ? [] : measure.textWidth(stall) <= measure.width ? [stall] : stall.split(' ')
  const places = stall === null ? (['after-name'] as const) : (['after-name', 'own-line'] as const)
  const fits = (line: NameLine) =>
    nameLineRuns(line, stall).every(run => measure.textWidth(run) <= measure.width) &&
    measure.lineCount(line) <= STATUS_TEXT_LINES
  const cuts = words.map((_, n) => {
    const kept = words.slice(0, words.length - n)
    return n === 0 ? kept : [...kept.slice(0, -1), `${kept.at(-1) ?? ''}…`]
  })
  const lines = cuts.flatMap(cut => {
    const placed = places.map((place: StallPlace) => ({ words: cut, place, stallWords })).filter(fits)
    const [first, ownLine] = placed
    const isOwnLineAsShort = first && ownLine && measure.lineCount(ownLine) <= measure.lineCount(first)

    return isOwnLineAsShort ? [ownLine] : placed
  })

  return lines[0] ?? { words: cuts.at(-1) ?? [name], place: places.at(-1) ?? 'own-line', stallWords }
}
