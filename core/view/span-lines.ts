import { cutForEllipsis, graphemesOf } from '../domain/text'
import type { Span } from '../domain/inline'

/** A span a look wraps into lines. `isUnbroken` keeps its spaces from breaking the line. */
type Wrapped = Span & { isUnbroken?: true }

/**
 * `spans` wrapped at word breaks to `width`, as `measure` counts it, cut after `limit` lines. A line breaks only
 * between graphemes. A cut line ends with the span `ellipsisAfter` makes from the last span it keeps, so the ellipsis
 * can take that span's color.
 */
export function spanLines<T extends Wrapped>(
  spans: T[],
  width: number,
  limit: number,
  ellipsisAfter: (last: T | undefined) => T,
  measure: (text: string) => number = text => text.length,
): T[][] {
  if (spans.every(s => !s.text) || limit < 1) return []
  const size = Math.max(1, width)
  type Character = { text: string; span: T }
  const lines: Character[][] = []
  let line: Character[] = []
  let used = 0
  let word: Character[] = []
  let spaces: Character[] = []
  let endsWithNewline = false
  const columns = (characters: Character[]) => characters.reduce((n, c) => n + measure(c.text), 0)
  const nextLine = () => {
    lines.push(line)
    line = []
    used = 0
  }
  const append = (characters: Character[]) => {
    for (const character of characters) {
      const cells = measure(character.text)
      if (line.length > 0 && used + cells > size) nextLine()
      line.push(character)
      used += cells
    }
  }
  const appendWord = () => {
    if (word.length === 0) return
    if (line.length > 0 && used + columns(spaces) + columns(word) > size) {
      nextLine()
      spaces = []
    }
    append(spaces)
    append(word)
    spaces = []
    word = []
  }
  for (const span of spans) {
    for (const character of graphemesOf(span.text)) {
      endsWithNewline = character === '\n' || character === '\r\n'
      if (endsWithNewline) {
        appendWord()
        nextLine()
        spaces = []
      } else if (/\s/.test(character) && !span.isUnbroken) {
        appendWord()
        spaces.push({ text: character, span })
      } else word.push({ text: character, span })
    }
  }
  appendWord()
  if (line.length > 0 || endsWithNewline) nextLine()
  const kept = lines.slice(0, limit)
  const last = kept.at(-1)
  if (kept.length < lines.length && last) {
    const shown = cutForEllipsis(last.map(c => c.text).join(''), t => measure(t) <= size)
    while (columns(last) > measure(shown)) last.pop()
    const ellipsis = ellipsisAfter(last.at(-1)?.span)
    last.push({ text: ellipsis.text, span: ellipsis })
  }

  return kept.map(characters => {
    const runs: T[] = []
    let previous: T | undefined
    for (const character of characters) {
      const run = runs.at(-1)
      if (previous === character.span && run) run.text += character.text
      else {
        runs.push({ ...character.span, text: character.text })
        previous = character.span
      }
    }
    return runs
  })
}
