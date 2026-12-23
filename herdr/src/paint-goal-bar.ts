import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { GoalBar, GoalSegment } from '../../core/view/goal-bar'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { fadeEl } from './paint-parts'
import { LINE_HEIGHT, SMALL_GAP, colorOf, faintOf, scopedId } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** A segment's height, and the space between two. */
const SEGMENT_H = SMALL_GAP
const SEGMENT_GAP = SMALL_GAP
/** The room after a bar with every slot filled for the space before the count and the count. */
const COUNT_ROOM = 14 * SMALL_GAP

const segmentW = (bar: GoalBar, room: number): number =>
  Math.max(SEGMENT_H, Math.floor((room - COUNT_ROOM - (bar.slots - 1) * SEGMENT_GAP) / bar.slots))

/** The color of a segment's line. A finished one's line stays faint under its fill, so it never shows ahead of it. */
const restColorOf = (s: GoalSegment | undefined, t: Theme) =>
  s?.tone && s.state !== 'done' ? colorOf(t, s.tone) : faintOf(t)

/**
 * One slot of the bar. Each part lies over the one before it, and all are drawn in every state, so each fades or grows
 * from where it was. A finished segment keeps the line of one under way beneath its fill, which grows over it. Its green
 * lies over the fill, since GPUI fades an opacity and sets a color at once.
 *
 * gpui-kit springs an element by its name, so each name that springs holds the segment's width. A pane dragged to a new
 * width then draws each part in its place at once, and no segment lies over the next.
 */
function slotEl(s: GoalSegment | undefined, n: number, width: number, p: Paint): Element {
  const { t } = p
  const isDone = s?.state === 'done'
  const fading = (part: string, isShown: boolean, el: Element) => {
    const name = `goal segment ${n} ${part}`

    return fadeEl(el.id(scopedId(name, p)), name, isShown ? 1 : 0, { duration: LEAVE_FADE_MS }, p)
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
    .id(scopedId(`goal segment ${n} fill ${width}`, p))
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
    .id(scopedId(`goal segment ${n} ${width}`, p))
    .absolute()
    .top((LINE_HEIGHT - SEGMENT_H) / 2)
    .left(n * (width + SEGMENT_GAP))
    .h(SEGMENT_H)
    .overflow_hidden()
    .w(s ? width : 0)
    .spring('width', HEIGHT_SPRING)
    .child(fading('to come', s?.state === 'to-come', toCome))
    .child(fading('under way', s !== undefined && s.state !== 'to-come', layer().bg(restColorOf(s, t))))
    .child(fill)
}

/**
 * The goal's progress bar, then its count. Every slot is drawn, the spare ones with no width, so a segment that comes
 * grows on the spring the count slides on, and the count never crosses it. The bar takes a met goal's narrower lines at all times, so its
 * segments keep their size as the goal is met.
 */
export function goalBarEl(bar: GoalBar, p: Paint): Element {
  const width = segmentW(bar, p.rowTextRoom)
  const count = div()
    .id(scopedId(`goal bar count ${width}`, p))
    .absolute()
    .top(0)
    .left(bar.segments.length * (width + SEGMENT_GAP) + SEGMENT_GAP)
    .spring('left', HEIGHT_SPRING)
    .text_color(p.t.muted)
    .child(bar.count)

  return div()
    .relative()
    .flex_1()
    .h(LINE_HEIGHT)
    .accessibility_label(bar.label)
    .children(Array.from({ length: bar.slots }, (_, n) => slotEl(bar.segments[n], n, width, p)))
    .child(count)
}
