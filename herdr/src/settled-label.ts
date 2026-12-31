import type { RowBlock } from './blocks'
import type { RowMotion } from './motion'
import type { Paint } from './paint-theme'

/** The key a settled row's result is measured under. */
export const settledLabelId = (id: string): string => `settled label ${id}`

/** The key the box of a settled row's result is measured under, at the height it is drawn. */
export const settledLabelBoxId = (id: string): string => `settled label box ${id}`

/**
 * The height the box of a settled row's result moves to: the result's measured height, so when its words change to
 * fewer or more lines the button under it glides. Undefined, for the content's own height, until it has measured and in
 * a draw that takes heights at once.
 */
export const settledLabelHeight = (id: string, p: Paint): number | undefined =>
  p.isAtOnce(settledLabelId(id)) ? undefined : p.heights.get(settledLabelId(id))

/**
 * How far a settled row's measured rest is under the height it moves to while its result's box springs. The row's box
 * then springs with it, as one move. A row still drawing the form it leaves draws no such box.
 */
export function settledLabelRise(r: RowBlock, m: RowMotion | undefined, p: Paint): number {
  if (!r.settled || m?.swap?.from != null) return 0
  const to = settledLabelHeight(r.id, p)
  const drawn = p.heights.get(settledLabelBoxId(r.id))

  return to === undefined || drawn === undefined ? 0 : to - drawn
}
