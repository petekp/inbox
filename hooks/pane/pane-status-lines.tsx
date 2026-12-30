import { desktopTextPt } from './desktop-metrics'
import type { PaneBase } from './pane-context'
import type { PaneRowKeys } from './pane-row-keys'
import type { PaneRowLines } from './pane-row-lines'
import {
  DESKTOP_ARM_GAP,
  DESKTOP_CELL_PT,
  DESKTOP_MARK_CELLS,
  DESKTOP_SIDE_CELLS,
  DESKTOP_TREE_AT,
  STATUS_PAD_Y,
  TREE_LINE_AT,
} from './pane-sizes'
import { STATUS_TEXT_LINES, type StatusBranch, type StatusStall } from '../../core/view/status-page'
import { statusNameSpans } from './status-name-spans'
import { desktopSpanLines, type TerminalSpan, terminalSpanLines } from './terminal-text'
import { cellWidth } from '../../core/domain/text'
import { cellStep, terminalDeepestAt } from '../../core/view/layout'
import { leastNameRoom } from '../../core/view/steps-owner'
import { paneDesktopTree } from './pane-desktop-tree'
import { desktopTextLines, stackedIn } from './pane-status-tops'
import type { Drawn, Lines } from './pane-status-tops'

/** The least space between a step's name and whom it waits on. */
const OWNER_GAP_CELLS = 2

export function paneStatusLines({
  Box,
  Text,
  pal,
  look,
  listColumns,
  terminalText,
  desktopColumnPt,
  markWidth,
  branch,
  desktopHairline,
}: Pick<PaneBase, 'Box' | 'Text' | 'pal' | 'look' | 'listColumns' | 'terminalText'> &
  Pick<PaneRowKeys, 'desktopColumnPt'> &
  Pick<PaneRowLines, 'markWidth' | 'branch' | 'desktopHairline'>) {
  /** Where a Status row's mark sits in the terminal: in the head's column, so the list lines up with it. */
  const statusMarkAt = TREE_LINE_AT
  /** How far each depth of a Status row steps in on the terminal, in cells. */
  const statusStep = cellStep(listColumns - 1 - statusMarkAt, markWidth, terminalDeepestAt)
  /** The text column of a Status line at `depth`, in cells on the terminal and in points on desktop. */
  const statusTextWidth = (depth: number) =>
    look === 'desktop'
      ? desktopColumnPt(1 + DESKTOP_MARK_CELLS * (depth * 2 + 1)) + DESKTOP_SIDE_CELLS * DESKTOP_CELL_PT
      : listColumns - 1 - statusMarkAt - markWidth - statusStep * depth
  /** The text column of a desktop block, which has no mark column, in points. */
  const desktopBlockWidth = desktopColumnPt(0) + DESKTOP_SIDE_CELLS * DESKTOP_CELL_PT
  const fitsStatusLine = (depth: number) => (text: string) =>
    look === 'desktop' ? desktopTextPt(text) <= statusTextWidth(depth) : cellWidth(text) <= statusTextWidth(depth)
  /**
   * A Status text: on the terminal its lines, each already wrapped, and on desktop one line that desktop wraps in
   * `widthPt`.
   */
  const wrappedText = (key: string, lines: TerminalSpan[][], widthPt: number): Drawn => {
    const count: Lines =
      look === 'desktop'
        ? desktopTextLines(
            lines
              .flat()
              .map(s => s.text)
              .join(''),
            widthPt,
          )
        : { least: lines.length, most: lines.length }

    return {
      el: (
        <Box key={key}>
          <Text wrap="wrap">{terminalText(lines)}</Text>
        </Box>
      ),
      lines: count,
    }
  }
  /** `spans` whole, wrapped to `width`. */
  const statusSpans = (key: string, spans: TerminalSpan[], width: number): Drawn =>
    wrappedText(key, look === 'desktop' ? [spans] : terminalSpanLines(spans, width), width)
  /** One text of a Status line `width` wide, wrapped to at most `limit` lines and cut with an ellipsis past them. */
  const statusTextIn = (key: string, spans: TerminalSpan[], width: number, limit = STATUS_TEXT_LINES): Drawn =>
    wrappedText(
      key,
      look === 'desktop' ? [desktopSpanLines(spans, width, limit)] : terminalSpanLines(spans, width, limit),
      width,
    )
  /** `statusTextIn` as wide as the text column at `depth`. */
  const statusPageText = (key: string, spans: TerminalSpan[], depth: number, limit = STATUS_TEXT_LINES): Drawn =>
    statusTextIn(key, spans, statusTextWidth(depth), limit)
  /**
   * A row's name with its stall word after `STALL_GAP`, or on its own line below the name, as `statusNameSpans` places
   * it.
   */
  const statusNameLine = (
    key: string,
    name: TerminalSpan,
    stall: StatusStall | null,
    depth: number,
    width = statusTextWidth(depth),
  ): Drawn => {
    if (!stall) return statusTextIn(key, [name], width)

    return statusSpans(key, statusNameSpans(look, name, stall, width), width)
  }
  /**
   * A step's name in `lineWidth` with `owner`, whom it waits on, at the right end of its first line, or under the name
   * where `leastNameRoom` says so.
   */
  const statusStepName = (key: string, name: TerminalSpan, owner: TerminalSpan | null, lineWidth: number): Drawn => {
    if (!owner) return statusTextIn(key, [name], lineWidth)
    const cell = look === 'desktop' ? DESKTOP_CELL_PT : 1
    const widthOf = look === 'desktop' ? desktopTextPt : cellWidth
    const width = lineWidth - widthOf(owner.text) - OWNER_GAP_CELLS * cell
    const isOwnerBeside = width >= leastNameRoom(name.text, widthOf)
    if (!isOwnerBeside) {
      const parts = [statusTextIn(`${key}-name`, [name], lineWidth), statusTextIn(`${key}-owner`, [owner], lineWidth)]

      return stackedIn(
        <Box key={key} flexDirection="column">
          {parts.map(p => p.el)}
        </Box>,
        parts,
      )
    }
    const lines =
      look === 'desktop'
        ? [desktopSpanLines([name], width, STATUS_TEXT_LINES)]
        : terminalSpanLines([name], width, STATUS_TEXT_LINES)
    const drawn = wrappedText(`${key}-name`, lines, width)

    return {
      el: (
        <Box key={key} flexDirection="row" alignItems="flex-start">
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            {drawn.el}
          </Box>
          <Box flexShrink={0} marginLeft={OWNER_GAP_CELLS}>
            <Text>{terminalText([[owner]])}</Text>
          </Box>
        </Box>
      ),
      lines: drawn.lines,
    }
  }
  /** A Status row frame's padding and 1 pt border above or below its text on desktop, in half lines. */
  const { desktopTreeLine } = paneDesktopTree({ Box, desktopHairline, pal })
  /**
   * The line that ties the rows under a subject to it, in the subject's mark column. `down` runs from under the
   * subject's mark to the end of its row. `mid` and `last` reach across to a child's mark, and `mid` runs on to the
   * next row, so a row that wraps keeps the line beside each of its lines. `depth` is the subject's.
   */
  const statusTree = (
    key: string,
    shape: 'down' | StatusBranch,
    depth: number,
    padY = STATUS_PAD_Y,
    padBelow = padY,
  ) => {
    if (look === 'terminal') {
      const at = statusMarkAt + statusStep * depth
      return shape === 'down' ? branch('pass', 0, at, pal.line, 1, key) : branch(shape, 0, at, pal.line, 0, key)
    }
    return desktopTreeLine(key, shape, {
      at: DESKTOP_MARK_CELLS * 2 * depth + DESKTOP_TREE_AT,
      arm: DESKTOP_MARK_CELLS * 2 - DESKTOP_TREE_AT - DESKTOP_ARM_GAP,
      edge: padY,
      edgeBelow: padBelow,
    })
  }

  return {
    statusMarkAt,
    statusStep,
    fitsStatusLine,
    statusTextWidth,
    desktopBlockWidth,
    statusSpans,
    statusTextIn,
    statusPageText,
    statusNameLine,
    statusStepName,
    statusTree,
  }
}

export type PaneStatusLines = ReturnType<typeof paneStatusLines>
