import { cellWidth, cutForEllipsis, cutLine, cutToCells } from '../../core/domain/text'
import { drawnSpans, type DrawnSpan } from '../../core/domain/inline'
import { spanLines } from '../../core/view/span-lines'
import type { Style } from './panel'
import { REPLY_FIELD_LINES } from '../../core/view/layout'
import { responseLeadCells } from '../../core/view/response'
import { inFieldOrder } from '../../core/view/field-buttons'

const ANSI = /\x1b\[[0-9;]*m/g
export const visibleLength = (s: string): number => cellWidth(s.replace(ANSI, ''))

export function fit(s: string, width: number): string {
  if (visibleLength(s) <= width) return s
  let out = ''
  let n = 0
  for (const part of s.split(/(\x1b\[[0-9;]*m)/)) {
    if (part.startsWith('\x1b[')) {
      out += part
      continue
    }
    const cells = cellWidth(part)
    if (n + cells > width - 1) return `${out}${cutToCells(part, width - 1 - n)}…\x1b[0m`
    out += part
    n += cells
  }

  return out
}

/** The fewest cells a title keeps when it is cut so the result mark after it stays in view. */
const MARKED_TITLE_CELLS = 12

/** A title cut to `room` cells, but never below `MARKED_TITLE_CELLS`, so a line's result mark is not cut off. */
export function cutTitle(title: string, room: number): string {
  const cells = Math.max(MARKED_TITLE_CELLS, room)

  return cellWidth(title) <= cells ? title : `${cutToCells(title, cells - 1)}…`
}

export function spread(left: string, right: string, width: number): string {
  const gap = width - visibleLength(left) - visibleLength(right)

  return gap >= 2 ? left + ' '.repeat(gap) + right : fit(left, width)
}

/** The separator between the parts of a line, as ` · ` joins them. A line never starts or ends with it. */
const SEPARATOR = '·'
const TRAILING_SEPARATOR = / ·$/

/** The spaces a line may break at: all but the no-break space. */
const BREAKS = /[^\S\xa0]+/

export function wrapText(text: string, width: number): string[] {
  const out: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.split(BREAKS).filter(Boolean)) {
      const long = cellWidth(word) > width ? cutToCells(word, width - 1) + '…' : word
      if (line === '') line = word === SEPARATOR ? '' : long
      else if (cellWidth(line) + 1 + cellWidth(long) <= width) line += ` ${long}`
      else {
        out.push(line.replace(TRAILING_SEPARATOR, ''))
        line = word === SEPARATOR ? '' : long
      }
    }
    out.push(line.replace(TRAILING_SEPARATOR, ''))
  }

  return out
}

/** `text` with a space in each word wider than `width`, so that `wrapText` breaks the word instead of cutting it. */
export function withLongWordsBroken(text: string, width: number): string {
  return text.replace(/(?:\S|\xa0)+/g, word => {
    const pieces: string[] = []
    let rest = word
    while (cellWidth(rest) > width) {
      const piece = cutToCells(rest, width)
      pieces.push(piece)
      rest = rest.slice(piece.length)
    }

    return [...pieces, rest].join(' ')
  })
}

/** `text` wrapped as `wrapText` does, with the words of what the person sent lined up after its arrow. */
export function wrapResult(text: string, width: number): string[] {
  const lead = responseLeadCells(text)
  if (lead === 0) return wrapText(text, width)

  return wrapText(text.slice(lead), width - lead).map((l, n) => (n === 0 ? text.slice(0, lead) : ' '.repeat(lead)) + l)
}

// A text field's lines at column `at`: `text` wrapped to `width` with the cursor after it, which the field has only
// at the end. Past `REPLY_FIELD_LINES` it shows the last of them, where the typing is.
/** The widest a text field wraps, in columns: about 80 characters, as `TEXT_FIELD_MAX_WIDTH_PT` gives the other looks. */
const FIELD_MAX_COLUMNS = 80

/** The columns a text field at column `at` of a panel `width` wide wraps its text in. */
const fieldColumns = (at: number, width: number) => Math.min(FIELD_MAX_COLUMNS, Math.max(10, width - at - 1))

export function fieldTextLines(text: string, at: number, width: number, s: Style): string[] {
  const lines = wrapText(`${text}\u0000`, fieldColumns(at, width)).slice(-REPLY_FIELD_LINES)

  return lines.map(l => ' '.repeat(at) + l.replace('\u0000', s.inverse(' ')))
}

/**
 * The keys under a text field at column `at`, ending at the field's right edge: Esc and the way out dim, then Enter and
 * the submit inverse, as the primary button.
 */
export function fieldKeysLine(labels: { leave: string; submit: string }, at: number, width: number, s: Style): string {
  const keys = inFieldOrder({ leave: s.dim(`esc ${labels.leave}`), submit: s.inverse(s.bold(` ↵ ${labels.submit} `)) })
  const line = keys.join('  ')

  return ' '.repeat(Math.max(at, at + fieldColumns(at, width) - visibleLength(line))) + line
}

/**
 * `title` wrapped at spaces to `first` cells on its first line and `next` on each line after it, in at most `maxLines`
 * lines. The last line is cut with an ellipsis when the rest does not fit.
 */
export function titleLines(title: string, first: number, next: number, maxLines: number): string[] {
  const [head = ''] = wrapText(title, first)
  const rest = title.trim().split(BREAKS).slice(head.split(BREAKS).length).join(' ')
  if (!rest) return [head]
  const after = wrapText(rest, next)
  if (after.length < maxLines) return [head, ...after]
  const last = after.slice(maxLines - 2).join(' ')
  const cut = cutLine(last, t => cellWidth(t) <= next)

  return [head, ...after.slice(0, maxLines - 2), cut]
}

export function indented(
  text: string,
  indent: number,
  width: number,
  maxLines: number,
  paint: (s: string) => string,
): string[] {
  const room = Math.max(10, width - indent - 1)
  const wrapped = wrapResult(text, room)
  const shown = wrapped.slice(0, maxLines)
  if (wrapped.length > maxLines)
    shown[maxLines - 1] = `${cutForEllipsis(shown[maxLines - 1]!, t => cellWidth(t) <= room)}…`

  return shown.map(l => ' '.repeat(indent) + paint(l))
}

const ITALIC = (s: string) => `\x1b[3m${s}\x1b[23m`
const STRIKE = (s: string) => `\x1b[9m${s}\x1b[29m`

/**
 * A span of the agent's text in the panel's styles, the rest of the line in `paint`. Bold and code draw at full
 * strength, as the terminal draws them, so they stand out of a dim line. A link's label is underlined and its address
 * muted.
 */
function spanText(span: DrawnSpan, paint: (s: string) => string, s: Style): string {
  if (span.isLinkAddress) return s.dim(span.text)
  if (span.code) return s.tone('code', span.text)
  let text = span.bold ? s.bold(span.text) : paint(span.text)
  if (span.italic) text = ITALIC(text)
  if (span.strike) text = STRIKE(text)

  return span.link ? s.underline(text) : text
}

/** `text` with the reason `why` muted after it, wrapped as one paragraph. */
export function indentedWithReason(
  { text, why }: { text: string; why: string | null },
  indent: number,
  width: number,
  s: Style,
): string[] {
  const room = Math.max(10, width - indent - 1)
  const spans =
    why === null
      ? [{ text, isWhy: false }]
      : [
          { text: `${text} `, isWhy: false },
          { text: why, isWhy: true },
        ]
  const lines = spanLines(spans, room, Infinity, () => ({ text: '…', isWhy: true }), cellWidth)

  return lines.map(line => ' '.repeat(indent) + line.map(x => (x.isWhy ? s.dim(x.text) : x.text)).join(''))
}

/** `text` wrapped to `room` cells, at most `maxLines` lines and cut with an ellipsis past them, each line painted. */
export function pageText(text: string, room: number, maxLines: number, paint: (t: string) => string): string[] {
  const wrapped = wrapText(text, room)
  const lines = wrapped.slice(0, maxLines)
  if (wrapped.length > lines.length) {
    const last = lines.pop() ?? ''
    lines.push(`${cutForEllipsis(last, t => cellWidth(t) <= room)}…`)
  }

  return lines.map(l => paint(l))
}

/** `text`, the agent's words with inline Markdown, drawn as `indented` draws plain text: wrapped and cut after `maxLines`. */
export function inlineIndented(
  text: string,
  indent: number,
  width: number,
  maxLines: number,
  paint: (s: string) => string,
  s: Style,
): string[] {
  const room = Math.max(10, width - indent - 1)
  const lines = spanLines(drawnSpans(text), room, maxLines, () => ({ text: '…' }), cellWidth)

  return lines.map(line => ' '.repeat(indent) + line.map(span => spanText(span, paint, s)).join(''))
}
