import type { PointView } from '../../core/view/points-page'
import type { PressLine } from './press-line'

export type CaptionLine = { text: string; tone: 'muted' | 'error' | 'changed'; isComment?: true }

/** The words under a picture: those that fit the band, and all of them. `isCut` says the band leaves some out. */
export type Caption = { name: string; short: CaptionLine[]; whole: CaptionLine[]; isCut: boolean }

export const CAPTION_TEXT = 14
export const CAPTION_LINE = 20
export const NAME_TEXT = 16
/** How many lines of words the band has room for under the name. */
export const CAPTION_LINES = 2
/** The share of its size that a letter of the app's font takes in a line, with some to spare. */
const LETTER_SHARE = 0.52

/** The start of `text` that fills at most `lines` lines of `letters` letters. */
function startOf(text: string, letters: number, lines: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const room = Math.floor(letters * lines)
  if (flat.length <= room) return flat
  const cut = flat.slice(0, Math.max(1, room - 1))
  const atWord = cut.lastIndexOf(' ')

  return `${(atWord > room / 2 ? cut.slice(0, atWord) : cut).trimEnd()}…`
}

/**
 * The caption of `point` in a column `width` wide. `text` is the point's words, or null where they fill the window.
 * What the last press on its open button did comes first, then what the agent changed, then the person's comment,
 * unless its field is open.
 */
export function captionOf(point: PointView, text: string | null, opened: PressLine | null, width: number): Caption {
  const lettersAt = (size: number) => width / (size * LETTER_SHARE)
  const letters = lettersAt(CAPTION_TEXT)
  const isTyping = point.field !== null
  const whole: CaptionLine[] = [
    ...(opened ? [{ text: opened.text, tone: opened.tone === 'error' ? ('error' as const) : ('muted' as const) }] : []),
    ...(point.change === null ? [] : [{ text: point.change, tone: 'changed' as const }]),
    ...(point.comment === null || isTyping
      ? []
      : [{ text: point.comment, tone: 'muted' as const, isComment: true as const }]),
    ...(text === null || text.trim() === '' ? [] : [{ text, tone: 'muted' as const }]),
  ]
  const shown = whole.slice(0, CAPTION_LINES)
  const linesEach = shown.length === 1 ? CAPTION_LINES : 1
  const short = shown.map(l => ({ ...l, text: startOf(l.text, letters - (l.isComment ? 3 : 0), linesEach) }))
  const name = startOf(point.name, lettersAt(NAME_TEXT) - 5, 1)
  const isCut = whole.length > short.length || name.endsWith('…') || short.some(l => l.text.endsWith('…'))

  return { name, short, whole, isCut }
}
