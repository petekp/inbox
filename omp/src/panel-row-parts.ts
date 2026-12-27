import { openRowCells } from '../../core/view/layout'
import { isSteppedIn } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'

/** The cell each part of an open row starts at, from the row's left edge. */
export type PartAt = (part: RowPart) => number

/** Where the parts of an open row start, with its title's text at `titleAt` and `textRoom` cells for that text. */
export function partsAt(titleAt: number, textRoom: number, labelCells: number): PartAt {
  const step = openRowCells(textRoom, labelCells)

  return part => (isSteppedIn(part) ? titleAt + step : titleAt)
}
