import type { PaneBase } from './pane-context'
import type { PaneRowFrame } from './pane-row-frame'
import type { PaneStatusLines } from './pane-status-lines'
import { ITEM_GAP_PT, LIST_GAP_PT, SECTION_GAP_PT } from '../../core/view/layout'
import { DESKTOP_HAIR_LINES, DESKTOP_LINE_PT, STATUS_PAD_Y } from './pane-sizes'
import { desktopFrameLines, exactly, plus, stackedIn } from './pane-status-tops'
import type { Drawn, Lines } from './pane-status-tops'
import { cellWidth } from '../../core/domain/text'

/**
 * The line that starts a part of the Status page, such as "Also needs you": its space, its title and its rule. The
 * title starts where the Goal heading does, at the mark column in the terminal and a row frame's edge on desktop, or
 * `markInset` further in, at the text column, as `headingsAt` says. The rule ends at the list's last column.
 */
export function paneStatusPart(
  {
    look,
    Box,
    Text,
    pal,
    view,
    listColumns,
    statusMarkAt,
    desktopFrame,
  }: Pick<PaneBase, 'look' | 'Box' | 'Text' | 'pal' | 'view' | 'listColumns'> &
    Pick<PaneStatusLines, 'statusMarkAt'> &
    Pick<PaneRowFrame, 'desktopFrame'>,
  markInset: number,
) {
  const headingInset = view.steps.headingsAt === 'text' ? markInset : 0
  const statusRuleAt = statusMarkAt + headingInset
  const statusRuleCells = Math.max(0, listColumns - statusRuleAt)
  /** A part drawn on one terminal line, and in `desktopLines` on desktop. */
  const oneLine = (el: JSX.Element, desktopLines: Lines | null): Drawn => ({
    el,
    lines: look === 'terminal' ? exactly(1) : desktopLines,
  })
  const desktopPartLines = plus(exactly(1), desktopFrameLines(STATUS_PAD_Y))
  /**
   * The space above a line that starts a section: `SECTION_GAP_PT` from the row above, less `rowAbovePad`, the padding
   * under that row, and `ownPad`, the line's own. The terminal draws whole lines, so its space is a blank line.
   */
  const sectionGap = (key: string, rowAbovePad: number, ownPad: number) => {
    const lines = (SECTION_GAP_PT - rowAbovePad - ownPad) / DESKTOP_LINE_PT

    return oneLine(<Box key={key} height={look === 'desktop' ? lines : 1} />, exactly(lines))
  }
  /** A part's line: the space above it, its title, then a rule. A part with no text draws the rule alone. */
  const statusPartLine = (id: string, text: string | null, isFirst: boolean, rowAbovePad = ITEM_GAP_PT / 2): Drawn => {
    const above = isFirst ? [] : [sectionGap('part-above', rowAbovePad, LIST_GAP_PT / 2)]
    const line = oneLine(
      look === 'desktop' ? (
        desktopFrame({
          padY: STATUS_PAD_Y,
          markCells: 0,
          hasSide: false,
          children: (
            <Box flexDirection="row" alignItems="center" paddingLeft={headingInset}>
              {text === null ? null : (
                <Box flexShrink={0} paddingRight={1}>
                  <Text bold>{text}</Text>
                </Box>
              )}
              <Box flexGrow={1} height={DESKTOP_HAIR_LINES} backgroundColor={pal.divider} />
            </Box>
          ),
        })
      ) : (
        <Box flexDirection="row">
          <Box width={statusRuleAt} flexShrink={0} />
          {text === null ? null : <Text bold>{`${text} `}</Text>}
          <Text color={pal.divider}>
            {'─'.repeat(Math.max(4, statusRuleCells - (text === null ? 0 : cellWidth(text) + 1)))}
          </Text>
        </Box>
      ),
      desktopPartLines,
    )

    return stackedIn(
      <Box key={`status-${id}`} flexDirection="column">
        {above.map(p => p.el)}
        {line.el}
      </Box>,
      [...above, line],
    )
  }

  return { statusPartLine, sectionGap }
}
