import { openRowCells, openRowColumns } from '../../core/view/layout'
import type { ModLook } from '../../core/view/rows'
import { terminalLabelCells } from './pane-row-keys'
import { DESKTOP_CELL_PT } from './pane-sizes'

/** Cells an answer's label starts in from its button's edge in the terminal, after its one-character hotkey. */
const ANSWER_LABEL_CELLS = terminalLabelCells({ hotkey: '1' })

/**
 * Where an open row's stepped-in parts sit, with `textRoom` for its title's text: `step`, how far in, in a Box's
 * cells, and `room`, the width they keep. `textRoom` and `room` are points on desktop and cells in the terminal.
 */
export function openRowStep(look: ModLook, textRoom: number): { step: number; room: number } {
  if (look === 'terminal') {
    const step = openRowCells(textRoom, ANSWER_LABEL_CELLS)

    return { step, room: textRoom - step }
  }
  const { step } = openRowColumns(textRoom)

  return { step: step / DESKTOP_CELL_PT, room: textRoom - step }
}
