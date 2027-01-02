import { PROJECT_TEXT_PT } from '../../core/view/layout'
import type { RowBlock } from './blocks'
import { MARK_W } from './paint-theme'
import type { Paint } from './paint-theme'

/** Where a row's parts sit across it: `text`, its title and everything under it, from its mark's left edge. */
export type RowColumns = { text: number }

/** How far a row steps in per depth: a row on a tree's arm by the tree's step, other rows by a mark. */
export const rowStep = (r: RowBlock, p: Paint) => (r.tree ? p.step : MARK_W)

/** The width inside a row's padding: a top-level row's text column and its mark's column, less the row's nesting. */
export const contentWidth = (r: RowBlock, p: Paint) => Math.max(0, p.rowTextRoom + MARK_W - r.depth * rowStep(r, p))

export const rowColumns = (r: RowBlock): RowColumns => ({
  text: r.isAtEdge ? 0 : r.icon ? PROJECT_TEXT_PT : MARK_W,
})
