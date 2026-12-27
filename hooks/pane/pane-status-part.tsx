import type { PaneBase } from './pane-context'
import type { PaneStatusLines } from './pane-status-lines'
import { ITEM_GAP_PT, LIST_GAP_PT, SECTION_GAP_PT } from '../../core/view/layout'
import { DESKTOP_CELL_PT, DESKTOP_HAIR_LINES, DESKTOP_LINE_PT, FRAME_INSET_PT } from './pane-sizes'
import { desktopSpaceLines, exactly, stackedIn } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { cellWidth } from '../../core/domain/text'

/** The line that starts a part of the Status page, such as "Also needs you": its space, its title and its rule. */
export function paneStatusPart({
  look,
  Box,
  Text,
  pal,
  listColumns,
  statusMarkAt,
  statusFrameEdge,
}: Pick<PaneBase, 'look' | 'Box' | 'Text' | 'pal' | 'listColumns'> &
  Pick<PaneStatusLines, 'statusMarkAt' | 'statusFrameEdge'>) {
  // A Status part's name starts at the mark column, where the Goal heading starts. In
  // the terminal its rule stops at the end of the list's columns. On desktop it runs to the pane's edge.
  const statusRuleAt = statusMarkAt
  const statusRuleCells = Math.max(0, listColumns - statusRuleAt)
  const desktopStatusRuleLeft = FRAME_INSET_PT / DESKTOP_CELL_PT
  /** A part drawn on one terminal line, and in `desktopLines` on desktop. */
  const oneLine = (el: JSX.Element, desktopLines: number): Drawn => ({
    el,
    lines: exactly(look === 'terminal' ? 1 : desktopLines),
  })
  /** A line of text that never wraps, in a Box padded by a frame's edge above and below, as a frame's text sits. */
  const desktopEdgedLine = 1 + 2 * desktopSpaceLines(statusFrameEdge)
  /**
   * The space above a labeled rule: `SECTION_GAP_PT` from the row above, less `rowAbovePad`, the padding under that row,
   * and the rule's own padding. The terminal draws whole lines, so its space is a blank line.
   */
  const gap = (key: string, rowAbovePad: number) => {
    const lines = (SECTION_GAP_PT - rowAbovePad - LIST_GAP_PT / 2) / DESKTOP_LINE_PT

    return oneLine(<Box key={key} height={look === 'desktop' ? lines : 1} />, lines)
  }
  /** A part's line: the space above it, its title, then a rule. A part with no text draws the rule alone. */
  const statusPartLine = (id: string, text: string | null, isFirst: boolean, rowAbovePad = ITEM_GAP_PT / 2): Drawn => {
    const above = isFirst ? [] : [gap('part-above', rowAbovePad)]
    const line = oneLine(
      look === 'desktop' ? (
        <Box flexDirection="row" alignItems="center" marginLeft={desktopStatusRuleLeft} paddingY={statusFrameEdge}>
          {text === null ? null : (
            <Box flexShrink={0} paddingRight={1}>
              <Text bold>{text}</Text>
            </Box>
          )}
          <Box flexGrow={1} height={DESKTOP_HAIR_LINES} backgroundColor={pal.divider} />
        </Box>
      ) : (
        <Box flexDirection="row">
          <Box width={statusRuleAt} flexShrink={0} />
          {text === null ? null : <Text bold>{`${text} `}</Text>}
          <Text color={pal.divider}>
            {'─'.repeat(Math.max(4, statusRuleCells - (text === null ? 0 : cellWidth(text) + 1)))}
          </Text>
        </Box>
      ),
      desktopEdgedLine,
    )

    return stackedIn(
      <Box key={`status-${id}`} flexDirection="column">
        {above.map(p => p.el)}
        {line.el}
      </Box>,
      [...above, line],
    )
  }

  return { statusPartLine }
}
