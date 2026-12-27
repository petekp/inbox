/** The narrowest result a look that draws in cells puts beside its button. */
export const SETTLED_RESULT_MIN_CELLS = 24

/** What shares a settled row's result line, in the look's own unit: the button's width, the gap before it and the least a result keeps beside it. */
type SettledLineSizes = { button: number; gap: number; minResult: number }

/**
 * Where a settled row draws the Cancel or Undo that takes its press back: at the end of the result's line, in the ages'
 * column, or under the result in a row `room` wide that would leave the result less than `minResult`. The room alone
 * decides, never the result or which of the two buttons shows, so the button's place holds while the row does. A row
 * whose close offers the button (`SettledState.offersUndo`) keeps that place, empty, once the button stops working.
 * `resultRoom` is what the result's line has, and a result beside the button is cut to it.
 */
export function settledLine(
  room: number,
  { button, gap, minResult }: SettledLineSizes,
): { isButtonUnder: boolean; resultRoom: number } {
  const roomBeside = room - gap - button
  const isButtonUnder = roomBeside < minResult

  return { isButtonUnder, resultRoom: isButtonUnder ? room : roomBeside }
}
