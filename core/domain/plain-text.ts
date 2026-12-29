// The plain words of what an agent or the inbox model writes for a row. A row draws no Markdown, so each text loses its
// markers as it is saved, and a link becomes its label and a step that opens it.

import type { Help } from '../../types'
import { parseInline } from './inline'
import { linkTarget } from './step-forms'
import { clipLabel } from './text'

const LINK_NAME_CHARS = 64

/** A Markdown link or image, or a code span, which hides any link inside it. */
const LINK = /`[^`\n]+`|(?<!\w)!?\[([^\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"\n]*")?\)/g

/** What a link leads to: an address, a path, a place in the page or a file name, not a call's argument. */
const ADDRESS = /[/:]|^#|\.\w+$/

const FENCE_LINE = /^[ \t]*`{3}[\w-]*[ \t]*(?:\n|$)/gm

/** A bullet or heading marker that starts a line, with words after it, so "* * * * *" and "# of users" stay as written. */
const LINE_MARKER = /^[ \t]*(?:-[ \t]+(?=\S)|\*[ \t]+(?=[\p{L}"'“‘`[(]|\*\*\S)|#{2,6}[ \t]+(?=\S)|#[ \t]+(?=\p{Lu}))/gmu

/** Whether the row takes a step that opens a link, so the text needs only the link's label. */
type TakesLink = (step: Help) => boolean

/** The step that opens a link's target. A path drops the line it points at, as in "/a/b.ts:12", which no app opens. */
function linkStep(target: string, label: string): Help | null {
  if (/^(?:\/|~\/)[^\s/]/.test(target)) return { kind: 'open', path: target.replace(/(?::\d+){1,2}$|#L\d.*$/, '') }
  const help = linkTarget(target)
  if (help === null || help === 'refused') return null

  return help.kind === 'link' ? { ...help, name: clipLabel(plainText(label), LINK_NAME_CHARS) } : help
}

/** A link's label, with its address after it when no step opens it. */
function linkWords(label: string, target: string, takesLink: TakesLink): string {
  const step = linkStep(target, label)
  if (step !== null && takesLink(step)) return label

  return target.endsWith(plainText(label)) ? target : `${label} (${target})`
}

function withoutMarkers(text: string, takesLink: TakesLink): string {
  const unlinked = text.replace(LINK, (whole: string, label?: string, target?: string) =>
    label !== undefined && target !== undefined && ADDRESS.test(target) ? linkWords(label, target, takesLink) : whole,
  )

  return parseInline(unlinked.replace(FENCE_LINE, '').replace(LINE_MARKER, ''))
    .map(span => {
      if (span.link) return `${span.text} (${span.link})`
      const isReadAsMarkdown = span.code === true && plainText(span.text) !== span.text

      return isReadAsMarkdown ? `\`${span.text}\`` : span.text
    })
    .join('')
}

/**
 * `text` without its Markdown markers. Code keeps its backticks when its own characters would read as Markdown, so they
 * survive, and cleaning a clean text changes nothing. A link `takesLink` refuses keeps its address after its label.
 */
export function plainText(text: string, takesLink: TakesLink = () => false): string {
  let plain = text
  for (;;) {
    const next = withoutMarkers(plain, takesLink)
    if (next === plain || next.trim() === '') return plain
    plain = next
  }
}

/** The target of a step written as one Markdown link, or the step as it is. */
export function stepText(step: string): string {
  const [link] = step.trim().matchAll(LINK)

  return link?.[2] !== undefined && link[0] === step.trim() ? link[2] : step
}

/** `text` with each Unicode escape an agent wrote out as plain characters, such as \u21a9 for "↩", decoded. */
export function unescaped(text: string): string {
  return text.replace(/\\u\{([\da-f]{1,6})\}|\\u([\da-f]{4})/gi, (escape, point?: string, unit?: string) => {
    const code = parseInt(point ?? unit ?? '', 16)
    if (point === undefined) return String.fromCharCode(code)

    return code <= 0x10ffff ? String.fromCodePoint(code) : escape
  })
}
