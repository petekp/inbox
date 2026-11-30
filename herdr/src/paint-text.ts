import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import type { DrawnSpan } from '../../core/view/inline'
import { DOT } from '../../core/view/rows'
import type { Aged, Tone } from './blocks'
import { partedEl } from './paint-parted'
import { lineEl } from './paint-parts'
import { statusPartEl } from './paint-status-line'
import { CONTROL_GAP, INSIDE_GAP, colorOf, faintOf, tint } from './paint-theme'
import type { Theme } from './paint-theme'

export const NO_BREAK_SPACE = '\u00a0'

/**
 * A paragraph of two colors. gpui-kit has no inline span, so each word is an item of a wrapping row, followed by a
 * no-break space. That space is as wide as the font's own at any text size, and a line end does not trim it. A word
 * wider than the line wraps inside its item. The paragraph flows as one text, and its wrapped lines start back at the
 * row's left edge.
 */
export const wordEls = (text: string, color: Color): Element[] =>
  text
    .split(' ')
    .filter(word => word)
    .map(word => statusPartEl(`${word}${NO_BREAK_SPACE}`).text_color(color))

/** A word of the agent's text: the pieces of each span it holds, and whether a space follows it. */
type Word = { pieces: DrawnSpan[]; isSpaced: boolean }

/** `spans` cut into words at their spaces. A code span stays one word, and a word can hold pieces of several spans. */
function wordsOf(spans: DrawnSpan[]): Word[] {
  const words: Word[] = []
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

/** The share of the text color behind a code span, so it reads as a soft chip on any row's background. */
const CODE_FILL_SHARE = 0.12

/** One piece of a word in its span's style. A link's address draws muted, and code in `mono` on a soft chip. */
const pieceEl = (s: DrawnSpan, color: Color, mono: string | null, t: Theme): Element =>
  statusPartEl(s.text)
    .text_color(s.isLinkAddress ? t.muted : color)
    .when(s.bold, e => e.font_semibold())
    .when(s.italic, e => e.italic())
    .when(s.strike, e => e.line_through())
    .when(s.link, e => e.underline())
    .when(s.code && mono, e => e.font_family(mono ?? ''))
    .when(s.code, e => e.bg(tint(color, CODE_FILL_SHARE)).rounded(3).px(2))

/**
 * The agent's text with its inline Markdown, as `wordEls` draws a paragraph, each word an item of a wrapping row.
 * Bold is semibold, a link's label is underlined with its address muted after it, and code is in the theme's code
 * font. A word that draws a line or a fill, as a link or code does, keeps its space out of that line or fill.
 */
export const spanWordEls = (spans: DrawnSpan[], color: Color, mono: string | null, t: Theme): Element[] =>
  wordsOf(spans).map(({ pieces, isSpaced }) => {
    const space = isSpaced ? NO_BREAK_SPACE : ''
    const [only] = pieces
    const isDecorated = pieces.some(p => p.link || p.code || p.strike)
    if (only && pieces.length === 1 && !isDecorated)
      return pieceEl({ ...only, text: `${only.text}${space}` }, color, mono, t)

    return h_flex()
      .min_w(0)
      .max_w_full()
      .items_baseline()
      .children([...pieces.map(p => pieceEl(p, color, mono, t)), ...(space ? [statusPartEl(space)] : [])])
  })

/**
 * A line of text `indent` in from its row's edge. A line of DOT-joined parts, such as a fold's note or a thread's place
 * and author, breaks between its parts, so no line starts or ends with a dot.
 */
export const partedTextEl = (text: string, color: Color, indent: number, t: Theme): Element =>
  text.includes(DOT)
    ? div()
        .pl(indent)
        .pt(INSIDE_GAP)
        .child(
          partedEl(
            text.split(DOT).map(part => statusPartEl(part).text_color(color)),
            t.muted,
          ),
        )
    : lineEl(text, color, indent)

/** A press's result under its buttons. An aged result's age draws faint whatever the result's color. */
export function feedbackEl(f: { text: string; tone: Tone; aged?: Aged }, t: Theme): Element {
  const cut = f.aged?.lead.length ?? f.text.length
  if (f.tone === 'muted' || cut >= f.text.length) return partedTextEl(f.text, colorOf(t, f.tone), 0, t).pt(CONTROL_GAP)

  return h_flex()
    .flex_wrap()
    .pt(CONTROL_GAP)
    .children([...wordEls(f.text.slice(0, cut), colorOf(t, f.tone)), ...wordEls(f.text.slice(cut), faintOf(t))])
}
