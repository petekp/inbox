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
const TERMINAL_CONTROL = new RegExp(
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
    const drawn = value.map(v => withDrawableText(v, isKept))

    return (drawn.some((v, i) => v !== value[i]) ? drawn : value) as T
  }
  if (!isPlainObject(value)) return value
  let drawn: Record<string, unknown> | null = null
  for (const [key, v] of Object.entries(value)) {
    if (isKept(key)) continue
    const d = withDrawableText(v, isKept)
    if (d !== v) (drawn ??= { ...value })[key] = d
  }

  return (drawn ?? value) as T
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max) + ' …[cut]'
}

export function clipLabel(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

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

export function clipMiddle(text: string, max: number, head: number): string {
  if (text.length <= max) return text

  return `${text.slice(0, head)}${NL}…[cut]${NL}${text.slice(text.length - (max - head))}`
}

const CUT = `${NL}…[cut]${NL}`
const CONTEXT = 384
const TICKS = '```'
const MARKED_FENCE = new RegExp(String.raw`(?:\[block \d+\]\n)?` + FENCE.source, 'g')
const DECISION = new RegExp(
  [
    /[?？؟]/,
    /\b(?:approval|approve|permission|consent|confirm|go[- ]ahead|sign[- ]off)\b/,
    /\b(?:your (?:ok(?:ay)?|call|go|choice|decision|input)|(?:if|once|until) you|waiting (?:on|for) you)\b/,
    /\b(?:say (?:when|the word)|let me know|please (?:choose|pick)|no longer|never mind|withdrawn)\b/,
    /\b(?:I(?:['’]ve| have)?|already) (?:sent|emailed|published|merged|posted|done)\b/,
  ]
    .map(pattern => pattern.source)
    .join('|'),
  'gi',
)

type Passage = { start: number; end: number }

/** A code block with its marker. Its backticks open at `ticks`, and its first line ends at `body`. */
type Fence = Passage & { ticks: number; body: number }

const OPENING_MAX = 80

function mergedPassages(ordered: Passage[]): Passage[] {
  const kept: Passage[] = []
  for (const span of ordered) {
    const previous = kept.at(-1)
    if (previous && span.start <= previous.end) previous.end = Math.max(previous.end, span.end)
    else kept.push(span)
  }

  return kept
}

function fencesIn(text: string): Fence[] {
  return Array.from(text.matchAll(MARKED_FENCE), m => {
    const ticks = m.index + m[0].indexOf(TICKS)

    return { start: m.index, end: m.index + m[0].length, ticks, body: text.indexOf(NL, ticks) + 1 }
  })
}

const without = (spans: Passage[], { start, end }: Passage) =>
  spans
    .flatMap(s => [
      { start: s.start, end: Math.min(s.end, start) },
      { start: Math.max(s.start, end), end: s.end },
    ])
    .filter(s => s.start < s.end)

/**
 * The parser reads any whole ``` block as something to copy or run, so a block shown in part gets ~~~ in place of its
 * backticks. It keeps its marker, its first line and its closing line. One with only a little in `spans` is left out.
 */
function excerpts(text: string, spans: Passage[], fences: Fence[]): string {
  let marked = text
  let kept = spans.filter(s => s.start < s.end)
  for (const fence of fences) {
    const shown = kept.reduce((n, s) => n + Math.max(0, Math.min(s.end, fence.end) - Math.max(s.start, fence.start)), 0)
    if (shown === 0 || shown === fence.end - fence.start) continue
    if (shown < CONTEXT) {
      kept = without(kept, fence)
      continue
    }
    const close = fence.end - TICKS.length
    for (const at of [fence.ticks, close]) marked = marked.slice(0, at) + '~~~' + marked.slice(at + TICKS.length)
    kept.push(
      { start: fence.start, end: Math.min(fence.body, fence.ticks + OPENING_MAX) },
      { start: close, end: fence.end },
    )
  }
  let through = 0
  let shown = ''
  for (const { start, end } of mergedPassages(kept.sort((a, b) => a.start - b.start))) {
    if (start > through) shown += CUT
    shown += marked.slice(start, end)
    through = end
  }

  return through < text.length ? shown + ' …[cut]' : shown
}

function decisionPassages(points: number[], length: number, budget: number) {
  let spans: Passage[] = []
  let used = 0
  for (const radius of [CONTEXT, CONTEXT / 2, CONTEXT / 4]) {
    spans = mergedPassages(
      points.map(point => ({
        start: Math.max(0, point - radius),
        end: Math.min(length, point + radius),
      })),
    )
    used = spans.reduce((total, span) => total + span.end - span.start + CUT.length, 0)
    if (used <= budget) return { spans, used }
  }

  const newest: Passage[] = []
  used = 0
  for (const span of spans.reverse()) {
    const available = budget - used - CUT.length
    if (available < CONTEXT / 2) break
    const start = Math.max(span.start, span.end - available)
    newest.push({ start, end: span.end })
    used += span.end - start + CUT.length
  }

  return { spans: newest.reverse(), used }
}

/**
 * Only the model can tell a request from a quote or a request withdrawn later. Keep their source passages in
 * order, narrowing the context before dropping older passages. Leave at least a quarter for the usual excerpt.
 */
export function clipReply(text: string, max: number, head: number): string {
  if (text.length <= max) return text

  const fences = fencesIn(text)
  const points: number[] = []
  let block = 0
  for (const match of text.matchAll(DECISION)) {
    while ((fences[block]?.end ?? Infinity) <= match.index) block++
    const fence = fences[block]
    if (!fence || match.index < fence.start) points.push(match.index)
  }

  const tail = max - head
  const covered = points.every(point => point + CONTEXT <= head || point - CONTEXT >= text.length - tail)
  const { spans, used } = covered
    ? { spans: [], used: 0 }
    : decisionPassages(points, text.length, Math.floor(max * 0.75))
  const remaining = max - used
  const opening = Math.floor((remaining * head) / max)
  const closing = remaining - opening
  spans.push({ start: 0, end: opening }, { start: text.length - closing, end: text.length })

  return excerpts(text, mergedPassages(spans.sort((a, b) => a.start - b.start)), fences)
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

/** The characters a reader sees in `text`, in order. */
export function graphemesOf(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), s => s.segment) : (text.match(GRAPHEME) ?? [])
}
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

/** A time of day in the person's locale, as "4:46 PM". */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
