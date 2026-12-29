import { parseInline } from '../../core/domain/inline'
import type { PaneBase } from './pane-context'
import type { TerminalSpan } from './terminal-text'

/** The pane's formatted text: inline Markdown, and lines already wrapped into spans. */
export function paneText({ Text, pal }: Pick<PaneBase, 'Text' | 'pal'>) {
  const inlineText = (text: string) =>
    parseInline(text).map((s, n) => (
      <Text key={String(n)}>
        <Text
          bold={s.bold}
          italic={s.italic}
          strikethrough={s.strike}
          underline={s.link ? true : undefined}
          color={s.code ? 'permission' : undefined}
        >
          {s.text}
        </Text>
        {s.link ? <Text color={pal.muted}>{` ${s.link}`}</Text> : null}
      </Text>
    ))
  const terminalText = (lines: TerminalSpan[][]) =>
    lines.flatMap((line, n) => [
      ...(n > 0 ? ['\n'] : []),
      ...line.map((span, i) => (
        <Text
          key={`${n}-${i}`}
          bold={span.bold}
          italic={span.italic}
          strikethrough={span.strike}
          underline={span.link ? true : undefined}
          color={
            span.color
              ? span.color
              : span.isNeedsYou
                ? (pal.tone.needsYou ?? pal.mark.needsYou)
                : span.isTasks
                  ? (pal.tone.tasks ?? pal.mark.tasks)
                  : span.isError
                    ? pal.tone.error
                    : span.isLinkAddress || span.isMuted
                      ? pal.muted
                      : span.isFaint
                        ? span.isOnSelection
                          ? (pal.selectionFaint ?? pal.faint)
                          : pal.faint
                        : span.code
                          ? 'permission'
                          : undefined
          }
        >
          {span.text}
        </Text>
      )),
    ])

  return { inlineText, terminalText }
}
