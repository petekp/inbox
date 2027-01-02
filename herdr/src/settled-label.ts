import { isAnswerLine, type RowBlock } from './blocks'
import type { RowMotion } from './motion'
import type { Paint } from './paint-theme'

/** The key a settled row's result is measured under. */
export const settledLabelId = (id: string): string => `settled label ${id}`

/** The key the box of a settled row's result is measured under, at the height it is drawn. */
export const settledLabelBoxId = (id: string): string => `settled label box ${id}`

/**
 * The height the box of a settled row's result moves to: the result's measured height, so when its words change to
 * fewer or more lines the button under it glides. Undefined, for the content's own height, until it has measured, in
 * a draw that takes heights at once, and while the lines of a form the row takes wait for its space: the row may have
 * settled before with fewer lines, and the words would show in a box still at that height.
 */
export function settledLabelHeight(id: string, m: RowMotion | undefined, p: Paint): number | undefined {
  const measured = p.heights.get(settledLabelId(id))
  const isFormWaiting = m?.swap?.isWaiting === true

  return p.isAtOnce(settledLabelId(id)) || isFormWaiting ? undefined : measured
}

/**
 * How far a settled row's measured rest is under the height it moves to while its result's box springs. The row's box
 * then springs with it, as one move. A row still drawing the form it leaves draws no such box.
 */
export function settledLabelRise(r: RowBlock, m: RowMotion | undefined, p: Paint): number {
  if (!r.settled || isAnswerLine(r) || m?.swap?.from != null) return 0
  const to = settledLabelHeight(r.id, m, p)
  const drawn = p.heights.get(settledLabelBoxId(r.id))

  return to === undefined || drawn === undefined ? 0 : to - drawn
}
