import { MARK_W } from './paint-theme'
import type { Paint } from './paint-theme'
import type { RowBlock } from './blocks'

/** How far a row steps in per depth: a row on a tree's arm by the tree's step, other rows by a mark. */
export const rowStep = (r: RowBlock, p: Paint) => (r.tree ? p.step : MARK_W)

/** The width inside a row's padding: a top-level row's text column and its mark's column, less the row's nesting. */
export const contentWidth = (r: RowBlock, p: Paint) => Math.max(0, p.rowTextRoom + MARK_W - r.depth * rowStep(r, p))

/** The width a row's title and its age share. */
export const titleLineWidth = (r: RowBlock, p: Paint) => contentWidth(r, p) - (r.isAtEdge ? 0 : MARK_W)
