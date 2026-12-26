import { cutAtWord, wordCuts } from '../../core/domain/text'
import { LINE_PT } from '../../core/view/layout'
import { COLLAPSED_TITLE_LINES } from '../../core/view/row-parts'
import { isOpenRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import type { FormSwap } from './form-swap'
import type { Sizes } from './heights'
import type { RowMotion } from './motion'

/** The height of `COLLAPSED_TITLE_LINES` lines, the most a collapsed title shows. */
export const CLIPPED_HEIGHT = COLLAPSED_TITLE_LINES * LINE_PT

/** The most a title's measured height can be and still fit `COLLAPSED_TITLE_LINES` lines, with half a px for rounding. */
const CUT_ROOM = CLIPPED_HEIGHT + 0.5

/** The most a title's measured height can be and still fit one line, with half a px for rounding. */
const LINE_ROOM = LINE_PT + 0.5

/** The punctuation a title ends with, such as "?" or ")". */
const END_PUNCTUATION = /[^\p{L}\p{N}\s]+$/u

/** The key a row's whole title is measured under, wrapped at the title's width, whatever form the title draws in. */
const wholeId = (id: string): string => `whole title ${id}`

/** The key one cut of a row's title is measured under. It ends with the row's id, as a moved row's copy reads it. */
const cutId = (id: string, cut: string): string => `title cut "${cut}" ${id}`

/** A title without the punctuation it ends with. */
const bareOf = (title: string): string => title.replace(END_PUNCTUATION, '')

/** The key a title is measured under without the punctuation it ends with. It ends with the row's id, as a moved row's copy reads it. */
const bareId = (id: string, bare: string): string => `bare title "${bare}" ${id}`

/** Whether the look has measured a row's title without its last punctuation at the width it measured the whole title. */
function isBareMeasured(r: RowBlock, sizes: Sizes): boolean {
  const width = sizes.widthOf(wholeId(r.id))

  return width !== undefined && sizes.widthOf(bareId(r.id, bareOf(r.title))) === width
}

/** Where a title breaks before its last word: after its last space, else before the character its punctuation follows. */
function lastWordAt(title: string): number {
  const lastSpace = title.lastIndexOf(' ')
  if (lastSpace > 0) return lastSpace + 1
  const bare = bareOf(title)
  const chars = [...bare]
  const lastChar = chars[chars.length - 1] ?? ''

  return bare.length > lastChar.length ? bare.length - lastChar.length : -1
}

/**
 * A row's title as the look draws it wrapped whole. Herdr's text layout can break a line between a word and the
 * punctuation after it, so a title that measures taller than its copy without its last punctuation has that
 * punctuation alone on its last line. That title breaks before its last word instead, which takes the same lines. A
 * title with no space, such as one in Chinese, breaks before the character its punctuation follows.
 */
export const wrappedTitleOf = (r: RowBlock, sizes: Sizes): string =>
  sizes.once(`wrapped ${r.id} ${r.title}`, () => wrapTitle(r, sizes))

function wrapTitle(r: RowBlock, sizes: Sizes): string {
  const whole = sizes.get(wholeId(r.id))
  const bare = sizes.get(bareId(r.id, bareOf(r.title)))
  const at = lastWordAt(r.title)
  const isEndAlone =
    whole !== undefined && bare !== undefined && isBareMeasured(r, sizes) && whole > bare + 0.5 && at > 0
  if (!isEndAlone) return r.title
  const lineEnd = r.title[at - 1] === ' ' ? at - 1 : at

  return `${r.title.slice(0, lineEnd)}\n${r.title.slice(at)}`
}

/** The key one line of a row's title is measured under, unwrapped. It ends with the row's id, as a moved row's copy reads it. */
const lineId = (id: string, line: string): string => `title line "${line}" ${id}`

const isOneLineRow = (r: RowBlock): boolean => r.settled !== null

/**
 * How a row's title draws when the row is not open: `text` on one line, `width` wide, cut with an ellipsis, or wrapped, `isClipped`
 * to `COLLAPSED_TITLE_LINES` lines while the look has not yet measured where it is cut, and the height it rests at,
 * undefined until the whole title is measured. With `secondLine`, `text` is the first line and `secondLine` the next,
 * cut on one line with an ellipsis, as for a word wider than a line.
 */
export type ShortTitle = {
  text: string
  secondLine?: string
  width?: number
  isOneLine: boolean
  isClipped: boolean
  height: number | undefined
}

/** Whether the look has measured every cut of a row's title at the width it measured the whole title. */
function isCutMeasured(r: RowBlock, sizes: Sizes): boolean {
  const width = sizes.widthOf(wholeId(r.id))

  return width !== undefined && wordCuts(r.title).every(cut => sizes.widthOf(cutId(r.id, cut)) === width)
}

/**
 * A row's title cut to `COLLAPSED_TITLE_LINES` lines: whole when it fits them, else cut after its last word that fits
 * them beside an ellipsis (`cutAtWord`), as the look measures each cut wrapped. When that cut takes one line, the word
 * after it is wider than a line, so the second line holds that word and the rest, cut inside it. A title with no word
 * that fits draws on one line, cut inside its first word.
 */
export const cutTitleOf = (r: RowBlock, sizes: Sizes): ShortTitle =>
  sizes.once(`cut ${r.id} ${r.title}`, () => cutTitle(r, sizes))

function cutTitle(r: RowBlock, sizes: Sizes): ShortTitle {
  const whole = sizes.get(wholeId(r.id))
  if (whole !== undefined && whole <= CUT_ROOM)
    return { text: wrappedTitleOf(r, sizes), isOneLine: false, isClipped: false, height: whole }
  if (whole === undefined || !isCutMeasured(r, sizes))
    return {
      text: wrappedTitleOf(r, sizes),
      isOneLine: false,
      isClipped: true,
      height: whole === undefined ? undefined : CLIPPED_HEIGHT,
    }
  const heightOf = (cut: string) => sizes.get(cutId(r.id, cut)) ?? Infinity
  const head = cutAtWord(r.title, cut => heightOf(cut) <= CUT_ROOM)
  if (head === null) return { text: r.title, isOneLine: true, isClipped: false, height: LINE_PT }
  const height = heightOf(`${head}…`)
  const lineEnd = r.title.indexOf(' ', head.length)
  if (height <= LINE_PT + 0.5 && lineEnd > 0)
    return {
      text: r.title.slice(0, lineEnd),
      secondLine: r.title.slice(lineEnd + 1),
      isOneLine: false,
      isClipped: false,
      height: CLIPPED_HEIGHT,
    }

  return { text: `${head}…`, isOneLine: false, isClipped: false, height }
}

/** Whether the look has measured the width of every line a row's title can be cut to. */
const areLinesMeasured = (r: RowBlock, sizes: Sizes): boolean =>
  linesOf(r.title).every(line => sizes.widthOf(lineId(r.id, line)) !== undefined)

/** The lines a row's title can draw as on one line, longest first: whole, or cut after one of its words. */
const linesOf = (title: string): string[] => [title, ...wordCuts(title)]

/**
 * A row's title on one line `width` wide: whole when it fits, else after its last word that fits beside an ellipsis.
 * It picks by each line's own width, so a row that settles takes the cut it rests at while its age, which takes part of
 * that line, still fades out. Before the lines are measured, or when not even the first word fits, it is the whole
 * title, which the look truncates inside a word.
 */
export const oneLineTitleOf = (r: RowBlock, sizes: Sizes, width: number | undefined): ShortTitle =>
  sizes.once(`one line ${width} ${r.id} ${r.title}`, () => oneLineTitle(r, sizes, width))

function oneLineTitle(r: RowBlock, sizes: Sizes, width: number | undefined): ShortTitle {
  const room = width ?? Infinity
  const fits = (line: string) => (sizes.widthOf(lineId(r.id, line)) ?? Infinity) <= room
  const text = linesOf(r.title).find(fits) ?? r.title

  return { text, width, isOneLine: true, isClipped: false, height: LINE_PT }
}

/**
 * Whether a row that is not open rests on one line. A row that settles takes one line at once, and one that Undo
 * brings back keeps it while its settled lines still show (`fromShown`), so the title changes form as its row does.
 */
const restsOnOneLine = (r: RowBlock, fromShown: RowBlock | null): boolean =>
  isOneLineRow(r) || (fromShown !== null && isOneLineRow(fromShown))

/** Whether the form a row's title rests in when the row is not open takes one line, and its height. */
export function titleFormOf(
  r: RowBlock,
  fromShown: RowBlock | null,
  sizes: Sizes,
): Pick<ShortTitle, 'isOneLine' | 'height'> {
  return restsOnOneLine(r, fromShown) ? { isOneLine: true, height: LINE_PT } : cutTitleOf(r, sizes)
}

/** The form a row's title rests in when the row is not open, with `lineWidth` the width a title on one line has. */
export const shortTitleOf = (
  r: RowBlock,
  fromShown: RowBlock | null,
  sizes: Sizes,
  lineWidth: number | undefined,
): ShortTitle => (restsOnOneLine(r, fromShown) ? oneLineTitleOf(r, sizes, lineWidth) : cutTitleOf(r, sizes))

/** Whether the settled form a row draws, if any, has no age beside its title. */
const isAloneOnLine = (r: RowBlock, fromShown: RowBlock | null): boolean =>
  [r, fromShown].find(form => form !== null && isOneLineRow(form))?.age === null

/**
 * The width a row's title has on one line: the whole of `titleLine`, the width the title and its age share, while the
 * settled form it draws has no age, or its title still changes to or from that form, else the width the title last
 * measured beside its age.
 */
export function lineWidthOf(
  r: RowBlock,
  m: RowMotion | undefined,
  sizes: Sizes,
  titleLine: number,
): number | undefined {
  const isAlone = m?.title?.isShortAlone ?? isAloneOnLine(r, m?.swap?.from ?? null)

  return isAlone ? titleLine : sizes.widthOf(wholeId(r.id))
}

/** The form a row changes from that it still draws, while its lines fade out. */
const fromShownOf = (s: FormSwap | null): RowBlock | null => (s !== null && s.inAt === null ? s.from : null)

/**
 * What a row's title glide reads of a block in a draw: whether it is open, rests on one line, has no age beside that
 * line, and its resting height.
 */
export type TitleRest = { isOpen: boolean; isOneLine: boolean; isAlone: boolean; height: number }

export function titleRestOf(b: Block | undefined, swap: FormSwap | null, sizes: Sizes): TitleRest | null {
  if (b?.kind !== 'row') return null
  const fromShown = fromShownOf(swap)
  const form = titleFormOf(b, fromShown, sizes)

  return {
    isOpen: isOpenRow(b),
    isOneLine: form.isOneLine,
    isAlone: isAloneOnLine(b, fromShown),
    height: form.height ?? LINE_PT,
  }
}

/** A copy of a row's title the look draws hidden, at the title's width or, with `isLine`, unwrapped, to measure it under `key`. */
type TitleCopy = { key: string; text: string; isLine?: true }

/**
 * The copies of a row's title the look measures: the whole title, the title without the punctuation it ends with while
 * the whole title may wrap and that copy is not measured at its width (`wrappedTitleOf`), while a title wider than a
 * line has cuts not measured at that width, each of them (`wordCuts`), and while its lines are not measured, each of
 * those unwrapped. Every title that wraps has its lines measured, so a row that settles takes its one-line cut in its
 * first draw. A change of the whole title's width alone draws again, so the cuts are measured at the new width.
 */
export const titleCopiesOf = (r: RowBlock, sizes: Sizes): TitleCopy[] =>
  sizes.once(`copies ${r.id} ${r.title}`, () => copyTitle(r, sizes))

function copyTitle(r: RowBlock, sizes: Sizes): TitleCopy[] {
  const whole = sizes.get(wholeId(r.id))
  const mayWrap = whole === undefined || whole > LINE_ROOM
  const bare = bareOf(r.title)
  const isBareDrawn = mayWrap && bare !== r.title && !isBareMeasured(r, sizes)
  const bareCopy = isBareDrawn ? [{ key: bareId(r.id, bare), text: bare }] : []
  const isWrapped = whole !== undefined && whole > LINE_ROOM
  const isCutDrawn = isWrapped && !isCutMeasured(r, sizes)
  const cuts = isCutDrawn ? wordCuts(r.title).map(cut => ({ key: cutId(r.id, cut), text: cut })) : []

  const isLineDrawn = isWrapped && !areLinesMeasured(r, sizes)
  const lines = isLineDrawn
    ? linesOf(r.title).map(line => ({ key: lineId(r.id, line), text: line, isLine: true as const }))
    : []

  return [{ key: wholeId(r.id), text: r.title }, ...bareCopy, ...cuts, ...lines]
}

/** Works out what a row's title draws, which grows with its words, so the row's own draw only reads it (`Sizes.once`). */
export function workOutTitle(r: RowBlock, m: RowMotion | undefined, sizes: Sizes, titleLine: number): void {
  shortTitleOf(r, m?.swap?.from ?? null, sizes, lineWidthOf(r, m, sizes, titleLine))
  wrappedTitleOf(r, sizes)
  titleCopiesOf(r, sizes)
}
