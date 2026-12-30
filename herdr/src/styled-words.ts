import { drawnSpans, type DrawnSpan } from '../../core/domain/inline'

/** Joins two words so a line never breaks between them. */
export const NO_BREAK_SPACE = '\u00a0'

/** The most characters of a word that is sure to fit one line of the narrowest pane, so it draws with no box to wrap in. */
const SURE_TO_FIT = 12

/**
 * A word of the agent's text with the space after it. A string is plain text sure to fit a line, which draws as text of
 * its row. Any other word is its parts: each span's piece it holds, or a string for a plain one.
 */
export type StyledWord = string | WordPart[]
export type WordPart = string | DrawnSpan

/** A word as its text is cut: the pieces of each span it holds, and whether a space follows it. */
type CutWord = { pieces: DrawnSpan[]; isSpaced: boolean }

/** `spans` cut into words at their spaces. A code span stays one word, and a word can hold pieces of several spans. */
function cutAtSpaces(spans: DrawnSpan[]): CutWord[] {
  const words: CutWord[] = []
  let pieces: DrawnSpan[] = []
  const endWord = () => {
    const last = words.at(-1)
    if (pieces.length > 0) words.push({ pieces, isSpaced: true })
    else if (last) last.isSpaced = true
    pieces = []
  }
  for (const span of spans)
    (span.code ? [span.text] : span.text.split(/\s+/)).forEach((part, n) => {
      if (n > 0) endWord()
      if (part) pieces.push({ ...span, text: part })
    })
  if (pieces.length > 0) words.push({ pieces, isSpaced: false })

  return words
}

/** Whether a span draws a line or a fill, as a link or code does. */
const isDecoratedSpan = (s: DrawnSpan): boolean => Boolean(s.link || s.code || s.strike)

const isStyledSpan = (s: DrawnSpan): boolean => isDecoratedSpan(s) || Boolean(s.bold || s.italic || s.isLinkAddress)

/** A word that draws a line or a fill, as a link or code does, keeps its space out of that line or fill. */
function styledWord({ pieces, isSpaced }: CutWord): StyledWord {
  const parts: WordPart[] = pieces.map(s => (isStyledSpan(s) || s.text.length > SURE_TO_FIT ? s : s.text))
  const last = parts.pop()
  if (last === undefined) return ''
  const space = isSpaced ? NO_BREAK_SPACE : ''
  if (typeof last === 'string') parts.push(`${last}${space}`)
  else if (space && (parts.length > 0 || isDecoratedSpan(last))) parts.push(last, space)
  else parts.push({ ...last, text: `${last.text}${space}` })
  const [only, ...more] = parts

  return typeof only === 'string' && more.length === 0 ? only : parts
}

/** The words of `spans`, worked out when the page is, since a long text has too many to work out in its row's own draw. */
const styledWordsOf = (spans: DrawnSpan[]): StyledWord[] => cutAtSpaces(spans).map(styledWord)

/** `text`'s words when its inline Markdown styles some of it. Plain text keeps the line that breaks between its dots. */
export function spansOf(text: string): { words?: StyledWord[] } {
  const spans = drawnSpans(text)
  const isStyled = spans.some(s => s.bold || s.italic || s.strike || s.code || s.link)

  return isStyled ? { words: styledWordsOf(spans) } : {}
}
