import { cellWidth } from '../../core/domain/text'
import { nameBeforeStall } from '../../core/view/status-name-line'
import type { NameLine } from '../../core/view/status-name-line'
import type { StatusStall } from '../../core/view/status-page'
import type { ModLook } from '../../core/view/rows'
import { STALL_GAP } from '../../core/view/status-page-parts'
import { desktopLines, desktopTextPt } from './desktop-metrics'
import { type TerminalSpan, terminalSpanLines } from './terminal-text'

const NO_BREAK_SPACE = '\u00a0'

/**
 * A name line's spans: the name's words in `name`'s style with a space that breaks between them, then the stall word,
 * muted or in the error color. Desktop wraps a line's text itself, so its words hold no-break spaces.
 */
function nameLineSpans(line: NameLine, name: TerminalSpan, tone: StatusStall['tone'], look: ModLook): TerminalSpan[] {
  const whole = (text: string) => (look === 'desktop' ? text.replaceAll(' ', NO_BREAK_SPACE) : text)
  const runs = (words: string[], span: Omit<TerminalSpan, 'text'>): TerminalSpan[] =>
    words.flatMap((word, n) => [
      ...(n > 0 ? [{ ...span, text: ' ' }] : []),
      { ...span, text: whole(word), isUnbroken: true as const },
    ])
  const stallSpans = runs(line.stallWords, tone === 'error' ? { isError: true } : { isMuted: true })
  const before: TerminalSpan =
    line.place === 'after-name' ? { text: whole(STALL_GAP), isMuted: true, isUnbroken: true } : { text: '\n' }

  return [...runs(line.words, name), before, ...stallSpans]
}

/** A row's name with its stall word as spans `width` wide, the name cut and the stall word placed by `nameBeforeStall`. */
export function statusNameSpans(look: ModLook, name: TerminalSpan, stall: StatusStall, width: number): TerminalSpan[] {
  const lineCount = (line: NameLine) => {
    const spans = nameLineSpans(line, name, stall.tone, look)
    if (look === 'terminal') return terminalSpanLines(spans, width).length
    return spans
      .map(s => s.text)
      .join('')
      .split('\n')
      .reduce((n, text) => n + desktopLines(text, width).length, 0)
  }
  const textWidth = (text: string) =>
    look === 'desktop' ? desktopTextPt(text.replaceAll(' ', NO_BREAK_SPACE)) : cellWidth(text)

  return nameLineSpans(nameBeforeStall(name.text, stall.text, { width, textWidth, lineCount }), name, stall.tone, look)
}
