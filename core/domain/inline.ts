import { drawableText } from './text'

export type Span = {
  text: string
  bold?: true
  italic?: true
  code?: true
  strike?: true
  /** An https URL. A link to anything else stays plain text. */
  link?: string
}

// Code first, so markers inside it stay literal. A marker opens and closes only beside a word, not beside the slashes,
// dots and commas of paths and file patterns, so "src/**/*.ts" and "*.ts,*.tsx" stay as written.
const INLINE = new RegExp(
  [
    '`([^`\\n]+)`',
    String.raw`(?<![\w*/])\*\*(?=[^\s/])(.+?)(?<=[^\s,])\*\*(?!\*)`,
    String.raw`~~(?=\S)(.+?)(?<=\S)~~`,
    String.raw`(?<![\w*/.-])\*(?=[^\s.*/,;:)\]}-])([^*\n]+?)(?<=[^\s/(,])\*(?![\w*/-]|\.\w)`,
    String.raw`(?<![\w/.-])_(?=[^\s/.])([^_\n]+?)(?<=[^\s/(,])_(?![\w/-]|\.\w)`,
    String.raw`\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)`,
  ].join('|'),
  'g',
)

/**
 * The spans of `written`, with bold, italic, strikethrough, code and https links. Bold may hold italic. Its terminal
 * controls go first, since the "[" of a color code reads as the start of a link.
 */
export function parseInline(written: string, outer: Omit<Span, 'text'> = {}): Span[] {
  const text = drawableText(written)
  const spans: Span[] = []
  let at = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) spans.push({ ...outer, text: text.slice(at, m.index) })
    const [, code, bold, strike, star, under, label, url] = m
    if (code !== undefined) spans.push({ ...outer, text: code, code: true })
    else if (bold !== undefined) spans.push(...parseInline(bold, { ...outer, bold: true }))
    else if (strike !== undefined) spans.push(...parseInline(strike, { ...outer, strike: true }))
    else if (star !== undefined || under !== undefined)
      spans.push({ ...outer, text: star ?? under ?? '', italic: true })
    else spans.push({ ...outer, text: label ?? '', link: url })
    at = m.index + m[0].length
  }
  if (at < text.length) spans.push({ ...outer, text: text.slice(at) })

  return spans
}

/** A span as a look that cannot open a link draws it. `isLinkAddress` marks a link's address, drawn muted after its label. */
export type DrawnSpan = Span & { isLinkAddress?: true }

/** The spans of `text` with each link's address after its label, as the terminal, desktop, omp and Herdr looks draw a link. */
export const drawnSpans = (text: string): DrawnSpan[] =>
  parseInline(text).flatMap(span =>
    span.link ? [span, { text: ` ${span.link}`, isLinkAddress: true as const }] : [span],
  )

/** The readable text of `text` without inline markdown markers, for surfaces that render plain strings. */
export const plainInline = (text: string): string =>
  parseInline(text)
    .map(span => span.text)
    .join('')
