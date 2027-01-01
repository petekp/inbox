import type { UiPressArgument } from 'claude-code'
import type { PrCheck, PressKind, PrThread, PrView } from '../../types'
import type { PaneBase, PaneHandlers, Row } from './pane-context'
import { ACTION_GLYPHS, type KeyAction, PR_KEYS } from './pane-keys'
import { commentEffect } from '../../core/view/pr-press'
import type { PrAction } from '../../core/view/pr-press'
import {
  checkRowText,
  PR_QUOTE_CHARS,
  prCheckId,
  prThreadId,
  splitFollowUps,
  threadRowText,
  treeThreadMark,
} from '../../core/view/pr-rows'
import { checkActions, threadActions } from '../../core/view/pr-tab'
import { checkKey, commentLine, commentParts, readableComment, threadWhere } from '../../core/domain/prs'
import { DOT } from '../../core/view/rows'
import { LEAD_END, lineCount, statusAfterTitle, terminalTextLines } from './terminal-text'
import { cellWidth, clipLabel } from '../../core/domain/text'
import { runningMark } from '../../core/view/timing'

export function panePrRows(
  {
    Text,
    pal,
    presses,
    Link,
    Box,
    Markdown,
    terminalText,
    lastActions,
    look,
    now,
  }: Pick<
    PaneBase,
    'Text' | 'pal' | 'presses' | 'Link' | 'Box' | 'Markdown' | 'terminalText' | 'lastActions' | 'look' | 'now'
  >,
  { runPress }: Pick<PaneHandlers, 'runPress'>,
) {
  const prPress = (p: PrAction['press'], kind: PressKind) => (press: UiPressArgument) => runPress(p, press, kind)
  const prKeyAction = (a: PrAction, row: string): KeyAction => {
    // A failed send's Try again repeats its button's press, so it needs a key of its own.
    const isResend = a.isRetry === true

    return {
      key: `${isResend ? 'retry' : a.press.action === 'undo' ? 'undo' : PR_KEYS[a.press.action]}-${row}`,
      label: a.label,
      emphasis: a.emphasis,
      kind: a.kind,
      ...(a.icon ? { icon: ACTION_GLYPHS[a.icon] } : {}),
      ...(a.hotkey ? { hotkey: a.hotkey } : {}),
      isOut: a.isOut,
      onPress: prPress(a.press, a.kind),
    }
  }
  const checkRow = (pr: PrView, c: PrCheck): Row => {
    const { actions } = checkActions(pr, c, presses)
    const { mark, lead, title, meta, fold } = checkRowText(pr, c, actions)
    return {
      id: prCheckId(pr, c),
      ...(fold ? { fold } : {}),
      handle: mark.text,
      handleTone: mark.tone ?? undefined,
      isMarkDone: mark.isDone,
      title,
      ...(c.finishedAt !== undefined ? { at: c.finishedAt } : {}),
      line: { ...(lead ? { before: `${lead}${LEAD_END}` } : {}), text: title, after: meta },
      subtitle: <Text color={pal.muted}>{lead ? `${lead}${DOT}${meta}` : meta}</Text>,
      body: null,
      keys: () => actions.map(a => prKeyAction(a, `${pr.ref}-${checkKey(c)}`)),
    }
  }
  const threadRow = (pr: PrView, t: PrThread, isNested = false): Row => {
    const id = prThreadId(pr, t)
    const { rest } = commentParts(t.body)
    /** The thread's file and line, then its author, on the same line when both `fits` one line. */
    const where = (fits: ((text: string) => boolean) | null) => {
      // A terminal without OSC 8 links draws a Link's raw URL after its text, and the mod cannot tell which terminal
      // it draws in. The row's Open comment opens the comment in every terminal.
      const fileAndLine =
        look === 'desktop' ? (
          <Link href={commentEffect(pr, t).target}>
            <Text underline>{threadWhere(t)}</Text>
          </Link>
        ) : (
          threadWhere(t)
        )
      const author = `${DOT}@${t.author}`
      const by = fits === null ? null : statusAfterTitle(author, threadWhere(t), fits)

      return by?.isUnder ? (
        <Box flexDirection="column">
          <Text color={pal.muted} wrap="wrap">
            {fileAndLine}
          </Text>
          <Text color={pal.muted}>{by.text}</Text>
        </Box>
      ) : (
        <Text color={pal.muted} wrap="wrap">
          {fileAndLine}
          {by ? by.text : author}
        </Text>
      )
    }
    const commentAt = (fits: ((text: string) => boolean) | null) => (
      <Box flexDirection="column">
        {rest ? <Markdown text={clipLabel(rest, PR_QUOTE_CHARS)} /> : null}
        {where(fits)}
        {t.reply ? (
          <Markdown text={`**@${t.reply.author}:** ${clipLabel(readableComment(t.reply.body), PR_QUOTE_CHARS)}`} />
        ) : null}
      </Box>
    )
    const replyText = t.reply ? `@${t.reply.author}: ${readableComment(t.reply.body)}` : ''
    const clippedComment = (lines: number, width: number) => {
      if (lines < 1) return null
      const restLines = terminalTextLines(rest, width).length
      const replyLines = terminalTextLines(replyText, width).length
      const rawTextLines = lineCount(rest, width) + 1 + lineCount(replyText, width)
      const fits = (text: string) => cellWidth(text) <= width
      if (rawTextLines <= lines && restLines + 1 + replyLines <= lines) return commentAt(fits)
      const restShown = Math.min(restLines, lines - 1)
      const replyShown = Math.min(replyLines, lines - 1 - restShown)

      return (
        <Box flexDirection="column">
          {rest && restShown > 0 ? (
            <Text wrap="wrap">{terminalText(terminalTextLines(rest, width, restShown))}</Text>
          ) : null}
          {where(fits)}
          {replyShown > 0 ? (
            <Text wrap="wrap">{terminalText(terminalTextLines(replyText, width, replyShown))}</Text>
          ) : null}
        </Box>
      )
    }
    const text = threadRowText(pr, t, lastActions, now, isNested)
    const mark = look === 'desktop' ? text.mark : treeThreadMark(text.mark)
    const actions = splitFollowUps(threadActions(pr, t, presses, null, isNested).actions)

    return {
      id,
      ...(isNested ? { isNested: true as const } : {}),
      handle: mark.isRunning && look !== 'desktop' ? runningMark(now) : mark.text,
      handleTone: mark.tone ?? undefined,
      ...(mark.isRunning ? { isHandleRunning: true } : {}),
      isMarkDone: mark.isDone,
      ...(text.fold ? { fold: text.fold } : {}),
      title: text.title,
      ...(t.at === null ? {} : { at: t.at }),
      line: {
        before: '',
        text: commentLine(t.body),
        after: text.meta,
      },
      body: commentAt(null),
      bodyAt: commentAt,
      clippedBody: clippedComment,
      keys: () => actions.keys.map(a => prKeyAction(a, t.id)),
      moreKeys: () => actions.more.map(a => prKeyAction(a, t.id)),
    }
  }

  return { prKeyAction, checkRow, threadRow }
}

export type PanePrRows = ReturnType<typeof panePrRows>
