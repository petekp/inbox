// The plain words of what an agent or the inbox model writes for a row. A row draws no Markdown, so each text loses its
// markers as it is saved, and a link becomes its label and a step that opens it.

import type { Help } from '../../types'
import { parseInline } from './inline'
import { linkTarget } from './step-forms'
import { clipLabel, drawableText, TERMINAL_CONTROL } from './text'

const LINK_NAME_CHARS = 64

/** A Markdown link or image. */
const LINK = /(?<!\w)!?\[([^\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"\n]*")?\)/g

/** What a link leads to: an address, a path, a place in the page or a file name, not a call's argument or a pattern. */
const ADDRESS = /^(?!\\)(?:#|.*(?:[/:]|\.\w+$))/

/** A pull request's or an issue's address, with its number. */
const NUMBERED = /\/(?:pull|issues|merge_requests)\/(\d+)(?=$|[/?#])/

/** A fenced block with its lines, or a code span. */
const CODE = /^[ \t]*`{3}[\w-]*[ \t]*\n((?:.*\n)*?)[ \t]*`{3}[ \t]*$\n?|`([^`\n]+)`/gm

/** What keeps its characters while the markers go: code, and a terminal control, whose "[" would read as a link's start. */
const KEPT_WHOLE = new RegExp(`${CODE.source}|(?:${TERMINAL_CONTROL.source})+`, 'gm')

const FENCE_LINE = /^[ \t]*`{3}[\w-]*[ \t]*(?:\n|$)/gm

/** A bullet or heading marker that starts a line, with words after it, so "* * * * *" and "# of users" stay as written. */
const LINE_MARKER =
  /^[ \t]*(?:-[ \t]+(?=\S)|\*[ \t]+(?=[\p{L}\p{Co}"'“‘[(]|\*\*\S)|#{2,6}[ \t]+(?=\S)|#[ \t]+(?=\p{Lu}))/gmu

/** What could read as a marker in code that lost its backticks. */
const MARKER_CHARS = /[*_~[\]`]|^[ \t]*[-#]/m

/** The first of the private characters that stand for what `KEPT_WHOLE` finds in a text while its markers go. */
const FIRST_STAND_IN = 0xf0000

/** Whether the row takes a step that opens a link, so the text needs only the link's label. */
type TakesLink = (step: Help) => boolean

/** The step that opens a link's target. A path drops the line it points at, as in "/a/b.ts:12", which no app opens. */
function linkStep(target: string, label: string): Help | null {
  if (/^(?:\/|~\/)[^\s/]/.test(target)) return { kind: 'open', path: target.replace(/(?::\d+){1,2}$|#L\d.*$/, '') }
  const help = linkTarget(target)
  if (help === null || help === 'refused') return null

  return help.kind === 'link' ? { ...help, name: clipLabel(label, LINK_NAME_CHARS) } : help
}

/**
 * A link's label, with its address after it when no step opens it. A pull request or issue the label does not number
 * gets its number, so "Merge the fix?" for #12 and for #13 stay two questions. `written` gives a part's own characters.
 */
function linkWords(label: string, target: string, written: (part: string) => string, takesLink: TakesLink): string {
  const plainLabel = drawableText(plainText(written(label)))
  const address = drawableText(written(target))
  const step = linkStep(address, plainLabel)
  if (step === null || !takesLink(step)) return address.endsWith(plainLabel) ? target : `${label} (${target})`
  const number = NUMBERED.exec(address)?.[1]
  const isNumbered = number === undefined || new RegExp(`(?<!\\d)${number}(?!\\d)`).test(plainLabel)

  return isNumbered ? label : `${label} (#${number})`
}

/** `text` without the markers outside its code and terminal controls, which stay as written. */
function withoutMarkers(text: string, takesLink: TakesLink): string {
  const kept: string[] = []
  const written = (part: string) => part.replace(/\p{Co}/gu, c => kept[(c.codePointAt(0) ?? 0) - FIRST_STAND_IN] ?? c)
  const unlinked = text
    .replace(KEPT_WHOLE, part => String.fromCodePoint(FIRST_STAND_IN + kept.push(part) - 1))
    .replace(LINK, (whole: string, label: string, target: string) =>
      label.trim() !== '' && ADDRESS.test(drawableText(written(target)))
        ? linkWords(label, target, written, takesLink)
        : whole,
    )
  const spans = parseInline(unlinked.replace(FENCE_LINE, '').replace(LINE_MARKER, ''))

  return written(spans.map(span => (span.link ? `${span.text} (${span.link})` : span.text)).join(''))
}

/**
 * `text` with its code bare. When some of it would then read as Markdown, each piece that holds a marker's characters
 * keeps its backticks. A block that holds a backtick keeps its fence.
 */
function withBareCode(text: string): string {
  const bareCode = (code: string, block?: string, span?: string) =>
    span ?? (block === undefined || block.includes('`') ? code : block)
  const bare = text.replace(CODE, bareCode)
  if (withoutMarkers(bare, () => false) === bare) return bare

  return text.replace(CODE, (code: string, block?: string, span?: string) =>
    MARKER_CHARS.test(span ?? block ?? '') ? code : bareCode(code, block, span),
  )
}

/**
 * `text` without its Markdown markers. The characters inside code survive, and cleaning a clean text changes nothing. A
 * link `takesLink` refuses keeps its address after its label. Terminal controls stay, since an answer sends an option as
 * the agent wrote it. `drawableText` drops them where a look draws the text.
 */
export function plainText(text: string, takesLink: TakesLink = () => false): string {
  let plain = text
  for (;;) {
    const next = withBareCode(withoutMarkers(plain, takesLink))
    if (next === plain || next.trim() === '') return plain
    plain = next
  }
}

/** An ask as its row shows it, for comparing one an agent wrote with a saved one. */
export const plainAsk = (ask: string): string => plainText(ask, () => true)

/** The target of a step written as one Markdown link, or the step as it is. */
export function stepText(step: string): string {
  const written = drawableText(step).trim()
  const [link] = written.matchAll(LINK)

  return link?.[2] !== undefined && link[0] === written ? link[2] : step
}

/** `text` with each Unicode escape an agent wrote out as plain characters, such as \u21a9 for "↩", decoded. */
export function unescaped(text: string): string {
  return text.replace(/\\u\{([\da-f]{1,6})\}|\\u([\da-f]{4})/gi, (escape, point?: string, unit?: string) => {
    const code = parseInt(point ?? unit ?? '', 16)
    if (point === undefined) return String.fromCharCode(code)

    return code <= 0x10ffff ? String.fromCodePoint(code) : escape
  })
}
