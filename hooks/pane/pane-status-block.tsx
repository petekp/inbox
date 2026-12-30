import type { PaneStatusGoalCtx } from './pane-context'
import { DESKTOP_MARK_CELLS, desktopPad } from './pane-sizes'
import {
  desktopFrameLines,
  desktopSpaceLines,
  desktopTextLines,
  exactly,
  inkLines,
  stackedIn,
} from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { SELECTION_BAR } from './terminal-text'
import { isStatusField } from '../../core/view/status-keys'
import { openGoalDraft } from '../../core/view/suggested-goals'

/** The blocks at the Status page's head, which have no mark column: the goal, the summary and the note. */
export function paneStatusBlocks({
  look,
  Box,
  Text,
  pal,
  Input,
  typing,
  drafts,
  listColumns,
  statusKeyRow,
  statusMarkAt,
  statusTextWidth,
  desktopBlockWidth,
  desktopFrame,
  markWidth,
}: PaneStatusGoalCtx) {
  const goalDraft = Input === null ? null : openGoalDraft({ typing, drafts })
  const isTypingGoal = goalDraft !== null
  const isTypingHere = Input !== null && typing !== null && isStatusField(typing)
  /** Whether the keys work on the block of target `id`. Desktop takes no keys, so it marks no block. */
  const isBlockSelected = (id: string) => look === 'terminal' && !isTypingHere && statusKeyRow?.id === id
  /** Lines at the head's column. The terminal marks the selected block as it does a row. */
  const block = (key: string, parts: Drawn[], isSelected = false): Drawn => {
    const children = parts.map(p => p.el)
    const frame: Drawn[] = look === 'desktop' ? [{ el: <Box key={`${key}-frame`} />, lines: desktopFrameLines(0) }] : []

    return stackedIn(
      look === 'desktop' ? (
        desktopFrame({ key, padY: 0, markCells: 0, hasSide: false, children })
      ) : (
        <Box
          key={key}
          flexDirection="column"
          paddingLeft={statusMarkAt}
          overflow="hidden"
          backgroundColor={isSelected ? pal.selection : undefined}
        >
          {children}
          {isSelected && !pal.selection ? (
            <Box key={`${key}-bar`} position="absolute" top={0} bottom={0} left={0} width={1}>
              <Text color={pal.key}>{SELECTION_BAR}</Text>
            </Box>
          ) : null}
        </Box>
      ),
      [...parts, ...frame],
    )
  }
  /** The width of a block's text: the list's columns past the head's column, or its points on desktop. */
  const blockWidth = look === 'desktop' ? desktopBlockWidth : listColumns - statusMarkAt
  /**
   * How far a marked goal's lines sit in from the head's column: the mark column's width, so they start where a
   * step's name does. Cells in both looks.
   */
  const markInset = look === 'desktop' ? DESKTOP_MARK_CELLS + 1 : markWidth
  /** The width of the text under a marked goal's heading, in the text column. */
  const insetWidth = look === 'desktop' ? statusTextWidth(0) : blockWidth - markWidth
  /** `parts` in the text column. */
  const inset = (key: string, parts: Drawn[]): Drawn =>
    stackedIn(
      <Box key={key} flexDirection="column" paddingLeft={markInset}>
        {parts.map(p => p.el)}
      </Box>,
      parts,
    )
  /** Text Claude Code or desktop wraps in a block `width` wide. */
  const wrapped = (el: JSX.Element, text: string, width = blockWidth): Drawn => ({
    el,
    lines: look === 'desktop' ? desktopTextLines(text, width) : inkLines(text, width),
  })
  /** A paragraph in `color`, muted unless it is given. Null is the theme's own text color. */
  const paragraph = (key: string, text: string, width = blockWidth, color: string | null = pal.muted) =>
    wrapped(
      <Box key={key}>
        <Text wrap="wrap" {...(color === null ? {} : { color })}>
          {text}
        </Text>
      </Box>,
      text,
      width,
    )
  /** A space inside a block, of `pt` in the Claude app and one line in the terminal. */
  const space = (key: string, pt: number): Drawn => {
    const pad = look === 'desktop' ? desktopPad(pt) : 1

    return {
      el: <Box key={key} flexShrink={0} paddingTop={pad} />,
      lines: exactly(look === 'desktop' ? desktopSpaceLines(pad) : 1),
    }
  }

  return {
    goalDraft,
    isTypingGoal,
    isBlockSelected,
    block,
    blockWidth,
    markInset,
    insetWidth,
    inset,
    wrapped,
    paragraph,
    space,
  }
}

export type PaneStatusBlocks = ReturnType<typeof paneStatusBlocks>
