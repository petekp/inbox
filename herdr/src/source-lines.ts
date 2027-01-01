import { cellWidth, graphemesOf } from '../../core/domain/text'
import { LINE_PT } from '../../core/view/layout'
import { HELD_STEP_LINES } from '../../core/view/projects-page'
import type { RowFrom } from '../../core/view/scoped-from'
import { isOpenRow } from './blocks'
import type { RowBlock } from './blocks'
import type { Sizes } from './heights'
import { workOutShares } from './line-shares'

/** A source in the lines it draws: the words `above` its last line, or null when it has one line, and the last line's. */
type SourceLines = { above: string | null; last: string }

const wholeKey = (id: string): string => `whole source ${id}`
const startKey = (id: string, start: string): string => `source start "${start}" ${id}`

/** The most letters of a word, such as a part of a path, that may be wider than a line, so that a line breaks inside it. */
const LINE_LETTERS = 24

const isWide = (char: string): boolean => cellWidth(char) > 1

/** Whether a line may end between two characters of a word: after a slash, or beside a wide one, as in Chinese, but not before its punctuation. */
const isWordBreak = (before: string, after: string): boolean =>
  (before === '/' && after !== '/') ||
  ((isWide(before) || isWide(after)) && /[\p{L}\p{N}]/u.test(after) && !/\p{Ps}/u.test(before))

/** `source` in the pieces a line may break between. A space ends the piece before it. */
function piecesOf(source: string): string[] {
  const pieces: string[] = []
  let before = ' '
  for (const char of graphemesOf(source)) {
    const isNewPiece = char !== ' ' && (before === ' ' || isWordBreak(before, char))
    if (isNewPiece) pieces.push(char)
    else pieces.push(`${pieces.pop() ?? ''}${char}`)
    before = char
  }

  return pieces
}

/** The starts of a source that a line may end with, longest first, without the whole: each between two pieces, and each inside a long piece. */
type Starts = { betweenPieces: string[]; insidePieces: string[]; all: string[] }

const startsOf = (source: string, sizes: Sizes): Starts => sizes.once(`starts ${source}`, () => findStarts(source))

function findStarts(source: string): Starts {
  const betweenPieces: string[] = []
  const insidePieces: string[] = []
  let done = ''
  for (const piece of piecesOf(source)) {
    if (done.trim()) betweenPieces.unshift(done.trimEnd())
    const chars = graphemesOf(piece.trimEnd())
    if (chars.length > LINE_LETTERS)
      chars.slice(1).forEach((_, n) => insidePieces.unshift(`${done}${chars.slice(0, n + 1).join('')}`))
    done += piece
  }

  return { betweenPieces, insidePieces, all: [...betweenPieces, ...insidePieces] }
}

/** Whether a measured `height` fits `lines` lines, with half a px for rounding. */
const fitsIn = (height: number, lines: number): boolean => height <= lines * LINE_PT + 0.5

/** Whether the look has measured every start of a row's source at the width it measured the whole source. */
function areStartsMeasured(r: RowBlock, source: string, sizes: Sizes): boolean {
  const width = sizes.widthOf(wholeKey(r.id))

  return (
    width !== undefined && startsOf(source, sizes).all.every(start => sizes.widthOf(startKey(r.id, start)) === width)
  )
}

/**
 * The longest start that fits `lines` lines. One that leaves a line empty stands before a piece wider than a line, so
 * the piece breaks inside instead.
 */
function startIn(lines: number, { betweenPieces, insidePieces }: Starts, heightOf: (start: string) => number) {
  const fits = (start: string): boolean => fitsIn(heightOf(start), lines)
  const between = betweenPieces.find(fits)
  const isEveryLineUsed = between !== undefined && !fitsIn(heightOf(between), lines - 1)

  return isEveryLineUsed ? between : (insidePieces.find(fits) ?? between)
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
    const above = startIn(linesAbove, startsOf(source, sizes), start => sizes.get(startKey(r.id, start)) ?? Infinity)

    return above === undefined ? { above: null, last: source } : { above, last: source.slice(above.length).trimStart() }
  })

type SourceCopy = { key: string; text: string }

/** The copies of a row's source the look draws hidden to measure: the whole, and each start of one that wraps. */
export const sourceCopiesOf = (r: RowBlock, source: string, sizes: Sizes): SourceCopy[] =>
  sizes.once(`source copies ${r.id} ${source}`, () => copySource(r, source, sizes))

function copySource(r: RowBlock, source: string, sizes: Sizes): SourceCopy[] {
  const whole = sizes.get(wholeKey(r.id))
  const isStartDrawn = whole !== undefined && !fitsIn(whole, 1) && !areStartsMeasured(r, source, sizes)
  const starts = isStartDrawn
    ? startsOf(source, sizes).all.map(start => ({ key: startKey(r.id, start), text: start }))
    : []

  return [{ key: wholeKey(r.id), text: source }, ...starts]
}

/** Works out what the line under a row's title draws, which grows with its words, so the row's own draw only reads it (`Sizes.once`). `rowFrom` is what the line ends with. */
export function workOutSource(r: RowBlock, rowFrom: RowFrom | undefined, sizes: Sizes): void {
  for (const { from } of r.body) if (from) workOutShares(from.lead, from, sizes)
  if (r.source === undefined) return
  const lines = r.isPlainSource ? sourceLinesOf(r, r.source, sizes) : null
  if (r.isPlainSource) sourceCopiesOf(r, r.source, sizes)
  if (rowFrom) workOutShares(lines?.last ?? r.source, rowFrom, sizes)
}
