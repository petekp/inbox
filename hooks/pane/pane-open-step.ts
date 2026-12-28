import { openRowCells, openRowColumns } from '../../core/view/layout'
import type { Connector } from '../../core/view/row-parts'
import type { ModLook } from '../../core/view/rows'
import { terminalLabelCells } from './pane-row-keys'
import { DESKTOP_CELL_PT } from './pane-sizes'

/** Cells an answer's label starts in from its button's edge in the terminal, after its one-character hotkey. */
const ANSWER_LABEL_CELLS = terminalLabelCells({ hotkey: '1' })

/**
 * Where an open row's buttons sit, with `textRoom` for its title's text: `step`, how far in its `connector` puts them,
 * in a Box's cells, and `room`, the width they keep. `textRoom` and `room` are points on desktop and cells in the terminal.
 */
export function openRowStep(look: ModLook, textRoom: number, connector: Connector): { step: number; room: number } {
  if (connector === null) return { step: 0, room: textRoom }
  if (look === 'terminal') {
    const step = openRowCells(textRoom, ANSWER_LABEL_CELLS)

    return { step, room: textRoom - step }
  }
  const { step } = openRowColumns(textRoom)

  return { step: step / DESKTOP_CELL_PT, room: textRoom - step }
}
