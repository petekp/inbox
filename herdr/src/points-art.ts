import type { PointView, PointsPage } from '../../core/view/points-page'
import type { Picture, PictureShown } from './point-pictures'

type Size = { width: number; height: number }

/** What fills the window for a point: its picture, that picture on its way, or its words where it has none. */
export type Art =
  | { key: string; is: 'picture'; picture: Picture }
  | { key: string; is: 'loading' }
  | { key: string; is: 'words'; number: number | null; name: string; text: string; why: string | null }

type PictureOf = (path: string) => PictureShown

const sideOf = (point: PointView, isBefore: boolean): { text: string; picture: string | null } =>
  isBefore && point.before ? point.before : point

export function artOf(point: PointView, isBefore: boolean, pictureOf: PictureOf): Art {
  const { number, name } = point
  const { text, picture } = sideOf(point, isBefore)
  const shown = picture === null ? null : pictureOf(picture)
  if (picture !== null && shown === null) return { key: `loading ${picture}`, is: 'loading' }
  if (shown !== null && 'path' in shown) return { key: `picture ${shown.path}`, is: 'picture', picture: shown }
  const why = shown === null ? (isBefore ? null : point.noPicture) : `No picture: ${shown.problem}`

  return { key: `words ${JSON.stringify([name, text, why])}`, is: 'words', number, name, text, why }
}

/** The points the person may see next, after the one on screen: the next without an answer, and those beside it. */
function pointsNear({ points, at }: PointsPage): PointView[] {
  const later = [...points.slice(at + 1), ...points.slice(0, at)]
  const near = [later.find(p => p.mark === null || p.mark === 'changed'), points[at + 1], points[at - 1]]

  return near.filter(p => p !== undefined)
}

/** The art to have ready behind the one on screen: the other side of its point, then the points near it. */
export function artAhead(page: PointsPage, pictureOf: PictureOf): Art[] {
  const shown = page.points[page.at]
  const other = shown?.before ? [artOf(shown, !page.isBefore, pictureOf)] : []

  return [...other, ...pointsNear(page).map(p => artOf(p, false, pictureOf))]
}

/** The files of every point's pictures, those the person sees first coming first. */
export function picturesOf(page: PointsPage): string[] {
  const shown = page.points[page.at]
  const all = [...(shown ? [shown] : []), ...pointsNear(page), ...page.points]
  const paths = all.flatMap(p => [p.picture, p.before?.picture ?? null])

  return [...new Set(paths.filter(path => path !== null))]
}

/** A picture grows to at most this many points for each of its pixels. */
const MOST_GROWN = 2
/** A picture this many times taller than it is wide fits the window's width, and scrolls. */
const TALL_SHARE = 3
const TALL_MIN_WIDTH = 480

/** Whether a picture is so tall that a thumb would show only its top. */
export const isTall = (size: Size): boolean => size.height > TALL_SHARE * size.width

/** The size a picture of `size` takes in `room`, whole, or for a tall one as wide as it is sharp. */
export function fitIn(size: Size, room: Size): Size & { isScrolled: boolean } {
  const isScrolled = isTall(size) && size.height > room.height
  const width = Math.min(room.width, Math.max(TALL_MIN_WIDTH, size.width / 2))
  const whole = Math.min(room.width / size.width, room.height / size.height, MOST_GROWN)
  const scale = isScrolled ? width / size.width : whole

  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale), isScrolled }
}

/** The place a picture of `size` takes to cover `box` from its middle, or from near the top for one of a phone. */
export function coverOf(size: Size, box: Size): Size & { left: number; top: number } {
  const scale = Math.max(box.width / size.width, box.height / size.height)
  const width = size.width * scale
  const height = size.height * scale

  return { width, height, left: (box.width - width) / 2, top: Math.max((box.height - height) / 2, -height / 8) }
}

/** The share of its size that a letter of the app's font takes, on average. */
const LETTER_SHARE = 0.5
const linesOf = (text: string, size: number, width: number): number =>
  text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil((line.length * LETTER_SHARE * size) / width)), 0)

const THUMB_WORDS = { share: 0.13, least: 8, most: 11, line: 1.1, pad: 2 }

/** The first of `words` that fill at most `lines` lines of `letters` letters, one string for each line. */
function firstLines(words: readonly string[], letters: number, lines: number): string[] {
  const filled: string[] = []
  for (const word of words) {
    const last = filled.at(-1)
    const isOnLast = last !== undefined && last.length + 1 + word.length <= letters
    if (!isOnLast && filled.length === lines) break
    if (isOnLast) filled[filled.length - 1] = `${last} ${word}`
    else filled.push(word.length > letters ? `${word.slice(0, letters - 1)}…` : word)
  }

  return filled
}

/** What a thumb of `box` reads for a point whose picture it does not show: as many first words of its name as fit. */
export function thumbWords(name: string, box: Size): { lines: string[]; size: number; line: number; pad: number } {
  const { share, least, most, line, pad } = THUMB_WORDS
  const size = Math.round(Math.max(least, Math.min(most, box.width * share)))
  const letters = Math.max(1, Math.floor((box.width - 2 * pad) / (size * LETTER_SHARE)))
  const room = Math.max(1, Math.floor((box.height - 2 * pad) / (size * line)))

  return { lines: firstLines(name.trim().split(/\s+/), letters, room), size, line: Math.round(size * line), pad }
}

export const WORDS_LINE = { name: 1.12, text: 1.45 }
const NAME_SIZE = { most: 84, least: 28, share: 0.066 }
const TEXT_SIZE = { most: 32, least: 16, share: 0.025 }
/** The share of the room that words set large fill at most. */
const WORDS_SHARE = 0.8
const SMALLER = 0.92

type WordSizes = { name: number; text: number }

/** How large a point's name and words are set in `room`, so that they fit it. The least sizes may not. */
export function wordSizes({ name, text }: { name: string; text: string }, room: Size): WordSizes {
  const heightAt = (s: WordSizes) =>
    linesOf(name, s.name, room.width) * s.name * WORDS_LINE.name +
    linesOf(text, s.text, room.width) * s.text * WORDS_LINE.text
  const startOf = (of: typeof NAME_SIZE) => Math.max(of.least, Math.min(of.most, room.width * of.share))
  let sizes = { name: startOf(NAME_SIZE), text: startOf(TEXT_SIZE) }
  const isLeast = (s: WordSizes) => s.name === NAME_SIZE.least && s.text === TEXT_SIZE.least
  while (heightAt(sizes) > room.height * WORDS_SHARE && !isLeast(sizes))
    sizes = {
      name: Math.max(NAME_SIZE.least, sizes.name * SMALLER),
      text: Math.max(TEXT_SIZE.least, sizes.text * SMALLER),
    }

  return { name: Math.round(sizes.name), text: Math.round(sizes.text) }
}
