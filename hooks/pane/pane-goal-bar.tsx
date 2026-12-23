import type { PaneBase } from './pane-context'
import type { PaneRowLines } from './pane-row-lines'
import { DESKTOP_CELL_PT, DESKTOP_HAIR_LINES, DESKTOP_LINE_PT } from './pane-sizes'
import { exactly } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import { SEGMENT_GAP_CELLS, SEGMENT_LINES, segmentCells } from '../../core/view/goal-bar'
import type { GoalBar, GoalSegment } from '../../core/view/goal-bar'
import { SPACE_UNIT } from '../../core/view/layout'

/** Draws nothing. Desktop's Boxes take no label, so this Svg carries the bar's as the text a screen reader says. */
const BLANK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
/** A desktop segment's height and the space between two, in lines and in cells. */
const DESKTOP_SEGMENT_LINES = SPACE_UNIT / DESKTOP_LINE_PT
const DESKTOP_SEGMENT_GAP = SPACE_UNIT / DESKTOP_CELL_PT

/**
 * The goal's progress bar on the line under its text. The terminal draws each segment as a line of cells in a line `columns`
 * wide. Desktop draws filled Boxes, since box-drawing characters wrap there, and one growing Box a slot, so a full bar ends
 * where the line does however wide the pane is.
 */
export function paneGoalBar(
  { Box, Text, pal, look, svgCell }: Pick<PaneBase, 'Box' | 'Text' | 'pal' | 'look'> & Pick<PaneRowLines, 'svgCell'>,
  bar: GoalBar,
  columns: number,
  isSelected: boolean,
): Drawn {
  const isDesktop = look === 'desktop'
  const gap = isDesktop ? DESKTOP_SEGMENT_GAP : SEGMENT_GAP_CELLS
  const restColor = isSelected ? (pal.selectionFaint ?? pal.faint) : pal.faint
  const colorOf = (s: GoalSegment) => (s.tone ? pal.mark[s.tone] : s.state === 'done' ? pal.mark.working : restColor)
  const desktopSlot = (s: GoalSegment | undefined, n: number) => (
    <Box key={`goal-segment-${n}`} flexDirection="column" flexGrow={1} marginRight={n < bar.slots - 1 ? gap : 0}>
      {s && (
        <Box height={s.state === 'to-come' ? DESKTOP_HAIR_LINES : DESKTOP_SEGMENT_LINES} backgroundColor={colorOf(s)} />
      )}
    </Box>
  )
  const terminalSegment = (s: GoalSegment, n: number) => (
    <Box key={`goal-segment-${n}`} flexShrink={0} marginRight={n < bar.slots - 1 ? gap : 0}>
      <Text color={colorOf(s)}>{SEGMENT_LINES[s.state].repeat(segmentCells(bar, columns, n))}</Text>
    </Box>
  )

  return {
    el: (
      <Box key="goal-bar" flexDirection="row" alignItems="center" height={1}>
        {isDesktop
          ? Array.from({ length: bar.slots }, (_, n) => desktopSlot(bar.segments[n], n))
          : bar.segments.map(terminalSegment)}
        {isDesktop && <Box position="absolute">{svgCell(BLANK_SVG, bar.label)}</Box>}
      </Box>
    ),
    lines: exactly(1),
  }
}
