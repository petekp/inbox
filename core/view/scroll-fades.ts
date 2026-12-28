import { EDGE_PT, LINE_PT, ROW_PAD_PT } from './layout'
import { ENTER_FADE_MS, LEAVE_FADE_MS } from './row-fade'

/**
 * How far a list fades into the background at each edge of its window, in points. A list leaves at least the
 * bottom fade's height empty under its last row.
 */
export const SCROLL_FADE_PT = { top: EDGE_PT, bottom: 2 * EDGE_PT } as const

/** How long an edge's fade takes to come as rows go past the edge, and to go once the list reaches it. */
export const SCROLL_FADE_MS = { enter: ENTER_FADE_MS, leave: LEAVE_FADE_MS } as const

/** How near an end a list still counts as at it. gpui-kit's own test for the end allows 1 px, and a browser rounds. */
const END_SLACK_PT = 1

/** Whether rows sit above a list's window and below it, so the fade at that edge shows. */
export type ListEdges = { isAbove: boolean; isBelow: boolean }

/** The edges of a list scrolled `y` down in a window `height` tall, with `contentHeight` of rows and space. */
export const listEdges = (y: number, height: number, contentHeight: number): ListEdges => ({
  isAbove: y > END_SLACK_PT,
  isBelow: y + height < contentHeight - END_SLACK_PT,
})

/** The part of a window from `top` to `bottom` where rows can be read, clear of the fades that show. */
export const clearOfFades = (top: number, bottom: number, { isAbove, isBelow }: ListEdges) => ({
  top: top + (isAbove ? SCROLL_FADE_PT.top : 0),
  bottom: bottom - (isBelow ? SCROLL_FADE_PT.bottom : 0),
})

/** From the top of a row's box to the end of its first line, at most. */
export const FIRST_LINE_END_PT = ROW_PAD_PT + LINE_PT

/** Whether a row whose box starts at `top` can be read in `clear`, the part of its window clear of the fades. */
export const isFirstLineClear = (top: number, clear: { top: number; bottom: number }): boolean =>
  top >= clear.top && top + FIRST_LINE_END_PT <= clear.bottom
