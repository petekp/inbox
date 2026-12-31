import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { isDoneResult } from '../../core/view/feedback'
import type { DrawnSpan } from '../../core/domain/inline'
import { DOT } from '../../core/view/rows'
import type { PressLine } from './press-line'
import { RESPONSE_LEAD_PT } from '../../core/view/layout'
import { responseWords } from '../../core/view/response'
import { responseArrowEl } from './paint-chevron'
import { partedEl } from './paint-parted'
import { lineEl } from './paint-parts'
import { statusPartEl } from './paint-status-line'
import { CONTROL_GAP, INSIDE_GAP, colorOf, faintOf, tint } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { resultTintOf } from './paint-title-tint'
import { NO_BREAK_SPACE } from './styled-words'
import type { StyledWord, WordPart } from './styled-words'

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

/** The share of the text color behind a code span, so it reads as a soft chip on any row's background. */
const CODE_FILL_SHARE = 0.12

/** The colors and font of a styled text, worked out once for all its words. */
type TextStyle = { mutedColor: Color; codeFill: Color; mono: string | null }

/**
 * One piece of a word in its span's style. A link's address draws muted, and code in `mono` on a soft chip. The piece
 * takes the text's own color and wrapping from its row, since each call for a word of a long text adds steps to the draw.
 */
function pieceEl(s: DrawnSpan, style: TextStyle): Element {
  let piece = div().min_w(0).max_w_full().child(s.text)
  if (s.isLinkAddress) piece = piece.text_color(style.mutedColor)
  if (s.bold) piece = piece.font_semibold()
  if (s.italic) piece = piece.italic()
  if (s.strike) piece = piece.line_through()
  if (s.link) piece = piece.underline()
  if (!s.code) return piece
  if (style.mono) piece = piece.font_family(style.mono)

  return piece.bg(style.codeFill).rounded(3).px(2)
}

function styledWordEl(parts: WordPart[], style: TextStyle): Element | string {
  const els = parts.map(part => (typeof part === 'string' ? part : pieceEl(part, style)))
  const [only] = els

  return only && els.length === 1 ? only : h_flex().min_w(0).max_w_full().items_baseline().children(els)
}

/**
 * The agent's text with its inline Markdown, as `wordEls` draws a paragraph, each word an item of a wrapping row.
 * Bold is semibold, a link's label is underlined with its address muted after it, and code is in the theme's code
 * font. A word that draws a line or a fill, as a link or code does, keeps its space out of that line or fill.
 */
export function styledTextEl(words: StyledWord[], color: Color, mono: string | null, t: Theme): Element {
  const style = { mutedColor: t.muted, codeFill: tint(color, CODE_FILL_SHARE), mono }

  return h_flex()
    .flex_wrap()
    .whitespace_normal()
    .text_color(color)
    .children(words.map(word => (typeof word === 'string' ? word : styledWordEl(word, style))))
}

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

/** `mark` before a result's words, in the room the arrow takes before them. */
const labelMarkEl = (mark: string, color: Color): Element => lineEl(mark, color, 0).flex_none().w(RESPONSE_LEAD_PT)

/**
 * A press's result, `indent` in from its row's edge, after `mark` if it has one. Its words wrap after the mark and after
 * the arrow of what the person sent, where `core/view/response.ts:resultWordsPt` says they start.
 */
export function resultEl(text: string, color: Color, indent: number, t: Theme, mark = ''): Element {
  const words = responseWords(text)
  const el = partedTextEl(words ?? text, color, 0, t)
  if (words === null && mark === '') return el.pl(indent)

  return h_flex()
    .items_start()
    .min_w(0)
    .pl(indent)
    .children(mark === '' ? [] : [labelMarkEl(mark, color)])
    .children(words === null ? [] : [responseArrowEl(color)])
    .child(div().flex_1().min_w(0).child(el))
}

/** The result under its buttons of a press on row `id`. A done or failed result's age draws faint whatever its color. */
export function feedbackEl(id: string, f: PressLine, p: Paint): Element {
  const { t } = p
  const color = resultTintOf(id, f, p) ?? colorOf(t, f.tone)
  const isUnderWay = f.tone === 'muted' && !isDoneResult(f.source ?? null)
  const cut = f.aged?.lead.length ?? f.text.length
  if (isUnderWay || cut >= f.text.length) return resultEl(f.text, color, 0, t).pt(CONTROL_GAP)

  const lead = f.text.slice(0, cut)
  const sent = responseWords(lead)
  const line = h_flex()
    .flex_wrap()
    .children([...wordEls(sent ?? lead, color), ...wordEls(f.text.slice(cut), faintOf(t))])
  if (sent === null) return line.pt(CONTROL_GAP)

  return h_flex().items_start().pt(CONTROL_GAP).child(responseArrowEl(color)).child(line.flex_1().min_w(0))
}
