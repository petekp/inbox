import { openRowColumns, PROJECT_TEXT_PT } from '../../core/view/layout'
import type { Connector, RowPart } from '../../core/view/row-parts'
import { isSteppedIn } from '../../core/view/row-parts'
import type { RowBlock } from './blocks'
import { MARK_W } from './paint-theme'
import type { Paint } from './paint-theme'

/**
 * Where a row's parts sit across it, from its mark's left edge: `text`, its title and the text under it, `controls`, the
 * parts its `connector` leads to, `controlsRoom`, the width those have, and the connector's trunk and arms.
 */
export type RowColumns = {
  text: number
  controls: number
  controlsRoom: number
  trunk: number
  armEnd: number
  connector: Connector
}

/** How far a row steps in per depth: a row on a tree's arm by the tree's step, other rows by a mark. */
export const rowStep = (r: RowBlock, p: Paint) => (r.tree ? p.step : MARK_W)

/** The width inside a row's padding: a top-level row's text column and its mark's column, less the row's nesting. */
export const contentWidth = (r: RowBlock, p: Paint) => Math.max(0, p.rowTextRoom + MARK_W - r.depth * rowStep(r, p))

export function rowColumns(r: RowBlock, p: Paint): RowColumns {
  const markRoom = r.icon ? PROJECT_TEXT_PT : MARK_W
  const text = r.isAtEdge ? 0 : markRoom
  const textRoom = contentWidth(r, p) - text
  const { step, trunk, armEnd } = openRowColumns(textRoom)

  return {
    text,
    controls: text + step,
    controlsRoom: Math.max(0, textRoom - step),
    trunk: text + trunk,
    armEnd: text + armEnd,
    connector: r.connector ?? null,
  }
}

/** Where `part` starts in a row with columns `x`. */
export const partX = (part: RowPart, x: RowColumns): number => (isSteppedIn(part, x.connector) ? x.controls : x.text)
