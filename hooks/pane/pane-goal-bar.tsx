import type { PaneBase } from './pane-context'
import { DESKTOP_CELL_PT, DESKTOP_HAIR_LINES, DESKTOP_LINE_PT } from './pane-sizes'
import { exactly } from './pane-status-tops'
import type { Drawn } from './pane-status-tops'
import {
  BAR_COUNT_GAP_CELLS,
  SEGMENT_GAP_CELLS,
  SEGMENT_LINES,
  segmentCells,
  segmentWidth,
} from '../../core/view/goal-bar'
import type { GoalBar, GoalSegment } from '../../core/view/goal-bar'
import { SPACE_UNIT } from '../../core/view/layout'

/** A desktop segment's height and the space between two, in lines and in cells. */
const DESKTOP_SEGMENT_LINES = SPACE_UNIT / DESKTOP_LINE_PT
const DESKTOP_SEGMENT_GAP = SPACE_UNIT / DESKTOP_CELL_PT

/**
 * The goal's progress bar on the line under its text, `columns` cells wide. The terminal draws each segment as a line of cells,
 * and desktop as a filled Box, since box-drawing characters wrap there.
 */
export function paneGoalBar(
  { Box, Text, pal, look }: Pick<PaneBase, 'Box' | 'Text' | 'pal' | 'look'>,
  bar: GoalBar,
  columns: number,
  isSelected: boolean,
): Drawn {
  const isDesktop = look === 'desktop'
  const gap = isDesktop ? DESKTOP_SEGMENT_GAP : SEGMENT_GAP_CELLS
  const restColor = isSelected ? (pal.selectionFaint ?? pal.faint) : pal.faint
  const colorOf = (s: GoalSegment) => (s.tone ? pal.mark[s.tone] : s.state === 'done' ? pal.mark.working : restColor)
  const segment = (s: GoalSegment) =>
    isDesktop ? (
      <Box
        width={segmentWidth(bar, columns, gap)}
        height={s.state === 'to-come' ? DESKTOP_HAIR_LINES : DESKTOP_SEGMENT_LINES}
        backgroundColor={colorOf(s)}
      />
    ) : (
      <Text color={colorOf(s)}>{SEGMENT_LINES[s.state].repeat(segmentCells(bar, columns))}</Text>
    )

  return {
    el: (
      <Box key="goal-bar" flexDirection="row" alignItems="center">
        {bar.segments.map((s, n) => (
          <Box key={`goal-segment-${n}`} flexShrink={0} marginRight={gap}>
            {segment(s)}
          </Box>
        ))}
        <Box flexShrink={0} marginLeft={BAR_COUNT_GAP_CELLS - gap}>
          <Text color={pal.muted}>{bar.count}</Text>
        </Box>
      </Box>
    ),
    lines: exactly(1),
  }
}
