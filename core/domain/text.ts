const NL = '\n'

const FENCE = /```[^\n]*\n([\s\S]*?)```/g

export function codeBlocks(reply: string): string[] {
  return [...reply.matchAll(FENCE)].map(m => (m[1] ?? '').replace(/\n$/, ''))
}

export function numberBlocks(reply: string): string {
  let n = 0

  return reply.replace(FENCE, block => `[block ${(n += 1)}]${NL}${block}`)
}

/**
 * A turn's reply for the inbox model: each text the agent wrote to the person, in order, a blank line apart. `final`
 * is the turn's last message as the host reports it apart from `texts`. It ends the reply unless `texts` ends with it.
 */
export function turnReply(texts: readonly string[], final = ''): string {
  const written = texts.filter(text => text.trim() !== '')
  const isFinalWritten = final.trim() === '' || written.at(-1)?.trim() === final.trim()

  return (isFinalWritten ? written : [...written, final]).join(`${NL}${NL}`)
}

/** A model's field, trimmed. Null when it is empty or a lone dash, which a model writes for none. */
export function dash(value: string | undefined): string | null {
  const v = (value ?? '').trim()

  return v === '' || v === '-' ? null : v
}

/**
 * What a terminal reads as control rather than text, as ECMA-48 defines it: an OSC, DCS, SOS, PM or APC string up to its
 * BEL or ST, a CSI sequence, any other escape sequence, and then any C0 control but tab and newline, DEL and any C1
 * control. An OSC string writes the clipboard (OSC 52) or a link (OSC 8).
 */
export const TERMINAL_CONTROL = new RegExp(
  [
    String.raw`(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x90\x98\x9c-\x9f]*(?:\x07|\x1b\\|\x9c)`,
    String.raw`(?:\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]`,
    String.raw`\x1b[\x20-\x2f]*[\x30-\x7e]`,
    String.raw`[\x00-\x08\x0b-\x1f\x7f-\x9f]`,
  ].join('|'),
  'g',
)
const HAS_CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/

/**
 * `text` as a look may draw it: without the terminal controls and escape sequences that text from the agent, the inbox
 * model or GitHub can hold. A terminal would run them, and Claude Code refuses a pane whose text holds one.
 */
export function drawableText(text: string): string {
  return HAS_CONTROL.test(text) ? text.replace(TERMINAL_CONTROL, '') : text
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value)

  return proto === Object.prototype || proto === null
}

/**
 * `value` with `drawableText` applied to each string in its arrays and plain objects, except under a key `isKept` keeps.
 * Each array and object that holds no such string comes back as it was.
 */
export function withDrawableText<T>(value: T, isKept: (key: string) => boolean): T {
  if (typeof value === 'string') return drawableText(value) as T
  if (Array.isArray(value)) {
    let drawn: unknown[] | null = null
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      const next = withDrawableText(item, isKept)
      if (next !== item) (drawn ??= value.slice())[i] = next
    }

    return (drawn ?? value) as T
  }
  if (!isPlainObject(value)) return value
  let drawn: Record<string, unknown> | null = null
  for (const key of Object.keys(value)) {
    if (isKept(key)) continue
    const item = value[key]
    const next = withDrawableText(item, isKept)
    if (next !== item) (drawn ??= { ...value })[key] = next
  }

  return (drawn ?? value) as T
}

/** Whether a character a reader sees always starts at `text[at]`: printable ASCII never joins what comes before it. */
function startsCharacter(text: string, at: number): boolean {
  const code = text.charCodeAt(at)

  return code >= 0x20 && code <= 0x7e
}

/** The nearest places at or before `at`, and at or after it, that split no character a reader sees, such as an emoji. */
function characterEdges(text: string, at: number): { before: number; after: number } {
  if (at <= 0) return { before: 0, after: 0 }
  if (at >= text.length) return { before: text.length, after: text.length }
  if (startsCharacter(text, at)) return { before: at, after: at }
  let start = at
  while (start > 0 && !startsCharacter(text, start)) start -= 1
  let end = at
  while (end < text.length && !startsCharacter(text, end)) end += 1
  let edge = start
  for (const character of graphemesOf(text.slice(start, end))) {
    const next = edge + character.length
    if (next > at) return { before: edge, after: edge === at ? at : next }
    edge = next
  }

  return { before: edge, after: edge }
}

/** Slices at most `max` UTF-16 code units from the start without splitting a character a reader sees. */
export function sliceHead(text: string, max: number): string {
  return text.slice(0, characterEdges(text, max).before)
}

/** Slices at most `count` UTF-16 code units from the end without splitting a character a reader sees. */
export function sliceTail(text: string, count: number): string {
  return text.slice(characterEdges(text, text.length - Math.max(0, count)).after)
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : sliceHead(text, max) + ' …[cut]'
}

export function clipLabel(text: string, max: number): string {
  return text.length > max ? `${sliceHead(text, max - 1)}…` : text
}

/**
 * `command` for a look that can break a line after a hyphen, with each flag kept whole. A word joiner, which draws
 * nothing, follows each hyphen inside a flag. Only for text the person cannot select, since a copy would hold the joiners.
 */
export const withWholeFlags = (command: string): string =>
  command.replace(/(^|\s)-[\w-]+/g, flag => flag.replace(/-(?=[\w-])/g, '-\u{2060}'))

/** The longest start of `line` that `fits` with an ellipsis after it, with no space or punctuation before the ellipsis. */
export function cutForEllipsis(line: string, fits: (withEllipsis: string) => boolean): string {
  const parts = graphemesOf(line)
  while (parts.length > 0 && !fits(`${parts.join('')}…`)) parts.pop()

  return parts.join('').replace(/[\s.,;:]+$/, '')
}

/**
 * The cuts of `line` at a word, longest first: each start of it that ends with one of its words, less any space or
 * punctuation before the ellipsis, then the ellipsis. The first is the whole line with an ellipsis.
 */
export function wordCuts(line: string): string[] {
  const words = line.split(' ')
  const cuts = words.map((_, n) =>
    words
      .slice(0, words.length - n)
      .join(' ')
      .replace(/[\s.,;:]+$/, ''),
  )

  return [...new Set(cuts.filter(Boolean).map(head => `${head}…`))]
}

/** The most words from the start of `line` that `fit` with an ellipsis after them, or null when not even one does. */
export function cutAtWord(line: string, fits: (withEllipsis: string) => boolean): string | null {
  return wordCuts(line).find(fits)?.slice(0, -1) ?? null
}

/**
 * `line` whole when it `fits`, or else cut with an ellipsis after its last word that fits, and inside a word only when
 * not even its first word fits beside the ellipsis.
 */
export function cutLine(line: string, fits: (text: string) => boolean): string {
  if (fits(line)) return line

  return `${cutAtWord(line, fits) ?? cutForEllipsis(line, fits)}…`
}

/** Where a phrase ends: after a comma or semicolon, or before "and". */
const PHRASE_END = /[,;](?=\s)|\s(?=and\s)/g

/**
 * `text` whole when it `fits`, or else cut with an ellipsis at the last phrase end that fits. When no phrase fits, it
 * keeps the first phrase whole, which may not fit, so it never ends in the middle of a phrase.
 */
export function cutAtPhrase(text: string, fits: (text: string) => boolean): string {
  if (fits(text)) return text
  const heads = [...text.matchAll(PHRASE_END)].map(m => `${text.slice(0, m.index).replace(/[\s.,;:]+$/, '')}…`)

  return heads.findLast(fits) ?? heads[0] ?? text
}

/** What stands in place of the part a cut leaves out. */
export const CUT = '…[cut]'

export function clipMiddle(text: string, max: number, head: number): string {
  if (text.length <= max) return text

  return `${sliceHead(text, head)}${NL}${CUT}${NL}${sliceTail(text, max - head)}`
}

const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

/** The jamo Hangul is written with, in the basic and extended blocks, grouped as Unicode's grapheme rules group them. */
const LEADING_JAMO = String.raw`[\u1100-\u115F\uA960-\uA97C]`
const VOWEL_JAMO = String.raw`[\u1160-\u11A7\uD7B0-\uD7C6]`
const TRAILING_JAMO = String.raw`[\u11A8-\u11FF\uD7CB-\uD7FB]`
const SYLLABLE = String.raw`[\uAC00-\uD7A3]`

/** The precomposed syllables with no trailing consonant: every 28th from U+AC00, for 19 leading consonants times 21 vowels. */
const OPEN_SYLLABLE = `[${Array.from({ length: 19 * 21 }, (_, i) => String.fromCharCode(0xac00 + i * 28)).join('')}]`

/**
 * One Hangul syllable as Unicode's grapheme rules join it: leading consonants, then vowels or a precomposed syllable,
 * then trailing consonants. Only a syllable with no trailing consonant takes more vowels.
 */
const HANGUL = `(?:${LEADING_JAMO}*(?:${VOWEL_JAMO}+|${OPEN_SYLLABLE}${VOWEL_JAMO}*|${SYLLABLE})${TRAILING_JAMO}*|${LEADING_JAMO}+|${TRAILING_JAMO}+)`

/** Two regional indicators, which draw one flag. A third starts the next flag. */
const FLAG = String.raw`[\u{1F1E6}-\u{1F1FF}]{2}`

/**
 * What stays with the character before it: combining marks, emoji modifiers, the tag characters of a flag such as
 * England's, ZWNJ, the halfwidth katakana voiced marks, and Thai and Lao SARA AM.
 */
const EXTEND = String.raw`\p{M}\p{Emoji_Modifier}\u{E0020}-\u{E007F}‌ﾞﾟำຳ`

/**
 * A grapheme where `Intl.Segmenter` is missing, as in Herdr's mod runtime: a flag, a Hangul syllable or one character,
 * with what extends it. U+200D joins the next character to it.
 */
const GRAPHEME = new RegExp(
  String.raw`[${EXTEND}\u200D]+|(?:${FLAG}|${HANGUL}|[^${EXTEND}\u200D])(?:[${EXTEND}]|\u200D[^${EXTEND}\u200D]?)*`,
  'gu',
)

const SINGLE_CELL_TEXT = /^[ -~·…←↑→↓↵❯\u2500-\u257f]*$/

/** The characters a reader sees in `text`, in order. */
export function graphemesOf(text: string): string[] {
  if (SINGLE_CELL_TEXT.test(text)) return text.split('')
  return segmenter ? Array.from(segmenter.segment(text), s => s.segment) : (text.match(GRAPHEME) ?? [])
}

/** `text` without the last character a reader sees, as Backspace at its end leaves it. */
export const withoutLast = (text: string): string => graphemesOf(text).slice(0, -1).join('')

const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cc}\p{Cf}]+$/u
const EMOJI = /\p{Emoji_Presentation}|\uFE0F/u
const WIDE =
  /^[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u

/** How many cells one grapheme takes: `graphemeCells`, or the measure a host gave `countCellsWith`. */
let cellsOf: (grapheme: string) => number = graphemeCells

/**
 * Makes `cellWidth` and `cutToCells` count each grapheme with `measure`. A host whose terminal UI measures a line and
 * cuts one it counts too wide passes that measure, so a line a look fits to its width is never cut. Returns a call that
 * puts back the measure it replaced.
 */
export function countCellsWith(measure: (text: string) => number): () => void {
  const was = cellsOf
  cellsOf = measure
  return () => {
    cellsOf = was
  }
}

/**
 * The cells a terminal draws `text` in: two for an emoji or a wide East Asian character, however many code points it
 * takes, or as the host counts them (`countCellsWith`).
 */
export function cellWidth(text: string): number {
  if (cellsOf === graphemeCells && SINGLE_CELL_TEXT.test(text)) return text.length
  let cells = 0
  for (const segment of graphemesOf(text)) cells += cellsOf(segment)

  return cells
}

/** The longest start of `text` that fits in `cells`, never splitting a character. */
export function cutToCells(text: string, cells: number): string {
  let out = ''
  let used = 0
  for (const segment of graphemesOf(text)) {
    used += cellsOf(segment)
    if (used > cells) break
    out += segment
  }

  return out
}

function graphemeCells(grapheme: string): number {
  if (ZERO_WIDTH.test(grapheme)) return 0

  return EMOJI.test(grapheme) || WIDE.test(grapheme) ? 2 : 1
}

/** A length of time in its largest unit, as "55m", "3h" or "2d". Under a minute, "1m". */
export function duration(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000))
  if (min < 60) return `${min}m`
  const h = Math.round(min / 60)
  if (h < 48) return `${h}h`

  return `${Math.round(h / 24)}d`
}

export function ago(ms: number): string {
  return Math.round(ms / 60000) < 1 ? 'just now' : `${duration(ms)} ago`
}

/** A count with its singular or plural noun, as "1 session" or "3 sessions". */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** The seconds and the leading zero of a time such as "04:46:09 PM", which Herdr's mod runtime writes whatever it is asked. */
const UNASKED_SECONDS = /^0?(\d{1,2}:\d{2}):\d{2}/

/** A time of day in the person's locale, as "4:46 PM". */
export function clockTime(ms: number): string {
  return new Date(ms)
    .toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    .replace(UNASKED_SECONDS, '$1')
}
