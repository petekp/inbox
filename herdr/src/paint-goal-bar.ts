import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { GoalBar, GoalSegment } from '../../core/view/goal-bar'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { SMALL_SEGMENT_PT } from '../../core/view/layout'
import { fadeEl } from './paint-parts'
import { EDGE, LINE_HEIGHT, SMALL_GAP, TEXT_X, colorOf, faintOf } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** A segment's height, and the space between two. */
const SEGMENT_H = SMALL_GAP
const SEGMENT_GAP = SMALL_GAP
/** Where slot `n` of a bar `room` wide starts, on a whole point, so that a bar with every slot filled ends at `room`. */
const startOf = (n: number, bar: GoalBar, room: number): number => Math.round((n * (room + SEGMENT_GAP)) / bar.slots)

/** The color of a segment's line. A finished one's line stays faint under its fill, so it never shows ahead of it. */
const restColorOf = (s: GoalSegment | undefined, t: Theme) =>
  s?.tone && s.state !== 'done' ? colorOf(t, s.tone) : faintOf(t)

/** `widthKey` names the width the pane gives the bar, or is empty for a bar whose segments keep one width in every pane. */
type BarPlace = { name: string; room: number; widthKey: string }

/**
 * One slot of the bar. Each part lies over the one before it, and all are drawn in every state, so each fades or grows
 * from where it was. A finished segment keeps the line of one under way beneath its fill, which grows over it. Its green
 * lies over the fill, since GPUI fades an opacity and sets a color at once.
 *
 * gpui-kit springs an element by its name, so each name that springs holds `widthKey`. A pane dragged to a new
 * width then draws each part in its place at once, and no segment lies over the next. A goal that is met or opens again
 * keeps the names, so its segments spring to their new places as the goal's lines slide.
 */
function slotEl(
  s: GoalSegment | undefined,
  n: number,
  bar: GoalBar,
  { name: barName, room, widthKey }: BarPlace,
  p: Paint,
): Element {
  const { t } = p
  const segment = `${barName} segment ${n}`
  const left = startOf(n, bar, room)
  const width = Math.max(SEGMENT_H, startOf(n + 1, bar, room) - left - SEGMENT_GAP)
  const isDone = s?.state === 'done'
  const fading = (part: string, isShown: boolean, el: Element) => {
    const name = `${segment} ${part}`

    return fadeEl(el.id(name), name, isShown ? 1 : 0, { duration: LEAVE_FADE_MS }, p)
  }
  const layer = () =>
    div()
      .absolute()
      .top(0)
      .left(0)
      .w(width)
      .h(SEGMENT_H)
      .rounded(SEGMENT_H / 2)
  const toCome = div()
    .absolute()
    .top((SEGMENT_H - 1) / 2)
    .left(0)
    .w(width)
    .h(1)
    .bg(restColorOf(s, t))
  const fill = div()
    .id(`${segment} fill ${widthKey}`)
    .absolute()
    .top(0)
    .left(0)
    .h(SEGMENT_H)
    .overflow_hidden()
    .w(isDone ? width : 0)
    .spring('width', HEIGHT_SPRING)
    .child(layer().bg(t.foreground))
    .child(fading('green', s?.tone === 'success', layer().bg(colorOf(t, 'success'))))

  return div()
    .id(`${segment} ${widthKey}`)
    .absolute()
    .top((LINE_HEIGHT - SEGMENT_H) / 2)
    .left(left)
    .spring('left', HEIGHT_SPRING)
    .h(SEGMENT_H)
    .overflow_hidden()
    .w(s ? width : 0)
    .spring('width', HEIGHT_SPRING)
    .child(fading('to come', s?.state === 'to-come', toCome))
    .child(fading('under way', s !== undefined && s.state !== 'to-come', layer().bg(restColorOf(s, t))))
    .child(fill)
}

/**
 * A goal's progress bar, `room` wide, its elements named for `name`. Every slot is drawn, the spare ones with no width,
 * so a segment that comes grows on a spring.
 */
function barEl(bar: GoalBar, at: BarPlace, p: Paint): Element {
  return div()
    .relative()
    .h(LINE_HEIGHT)
    .accessibility_label(bar.label)
    .children(Array.from({ length: bar.slots }, (_, n) => slotEl(bar.segments[n], n, bar, at, p)))
}

/** The bar on the Status page. An open goal's line starts at the edge and a met goal's at the text column, and the bar spans either one. */
export function goalBarEl(bar: GoalBar, isAtEdge: boolean, p: Paint): Element {
  const room = isAtEdge ? p.rowTextRoom + TEXT_X - EDGE : p.rowTextRoom

  return barEl(bar, { name: 'goal', room, widthKey: `${room}` }, p).flex_1()
}

/** The bar beside a goal on All, as wide as its steps. */
export function smallGoalBarEl(name: string, bar: GoalBar, p: Paint): Element {
  const slots = bar.segments.length
  const room = slots * SMALL_SEGMENT_PT - SEGMENT_GAP

  return barEl({ ...bar, slots }, { name, room, widthKey: '' }, p)
    .flex_none()
    .w(room)
}
