import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { NARROW_STEP_LINE_PT, STEP_LINE_GAP_PT, STEP_LINE_PART_PT, STEP_LINE_PT } from '../../core/view/layout'
import type { ProjectLine } from '../../core/view/project-list'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { fadeEl } from './paint-parts'
import { LINE_HEIGHT, faintOf, mixInto } from './paint-theme'
import type { Paint } from './paint-theme'

/** A step to come, and a reached goal's line, take the text color at this share. */
const LINE_SHARE = 0.2

/** Where part `n` of `count` starts on a line `room` wide, on a whole point, so the last part ends at `room`. */
const startOf = (n: number, count: number, room: number, gap: number) => Math.round((n * (room + gap)) / count)

/**
 * The line at the end of a project's row: one part for each step of its goal, thick once the step is under way and
 * darker once it is done, or one closed line once the goal is reached. Every state of a part is drawn, so each fades
 * from where it was, and the gaps close on a spring. An element that springs is named for the line's width and its
 * count of parts, so another width or count takes its place at once.
 */
export function stepLineEl(name: string, { steps, isReached }: ProjectLine, isQuiet: boolean, p: Paint): Element {
  const { t } = p
  const room = p.isNarrow ? NARROW_STEP_LINE_PT : STEP_LINE_PT
  const count = steps.length
  const isRoomForGaps = room >= count * 2 * STEP_LINE_GAP_PT
  const gap = isReached ? 0 : isRoomForGaps ? STEP_LINE_GAP_PT : 1
  const { shown, toCome } = STEP_LINE_PART_PT
  const line = mixInto(t.foreground, t.background, LINE_SHARE)
  const muted = mixInto(t.muted, t.background, 1)
  const colors = isQuiet ? { done: faintOf(t), 'under-way': line } : { done: muted, 'under-way': faintOf(t) }

  return div()
    .relative()
    .flex_none()
    .w(room)
    .h(LINE_HEIGHT)
    .accessibility_label(`${steps.filter(s => s === 'done').length} of ${count} steps done`)
    .children(
      steps.map((state, n) => {
        const part = `${name} step ${n}`
        const left = startOf(n, count, room, gap)
        const width = Math.max(1, startOf(n + 1, count, room, gap) - left - gap)
        const layer = (is: string, isShown: boolean, height: number, color: typeof line) => {
          const layerName = `${part} ${is}`
          const el = div()
            .id(layerName)
            .absolute()
            .top((shown - height) / 2)
            .left(0)
            .right(0)
            .h(height)
            .bg(color)
          return fadeEl(el, layerName, isShown ? 1 : 0, { duration: LEAVE_FADE_MS }, p)
        }

        return div()
          .id(`${part} of ${count} in ${room}`)
          .absolute()
          .top((LINE_HEIGHT - shown) / 2)
          .h(shown)
          .left(left)
          .spring('left', HEIGHT_SPRING)
          .w(width)
          .spring('width', HEIGHT_SPRING)
          .child(layer('to come', !isReached && state === 'to-come', toCome, line))
          .child(layer('under way', !isReached && state === 'under-way', shown, colors['under-way']))
          .child(layer('done', !isReached && state === 'done', shown, colors.done))
          .child(layer('reached', isReached, shown, line))
      }),
    )
}
