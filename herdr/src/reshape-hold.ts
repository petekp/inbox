import type { Block } from './blocks'

/** The blocks that hang in the Status tree: a line, a note such as "+ 2 more" under a subject's children, and a session's name and what it does now on All. */
const isTreeKind = (b: Block): b is Extract<Block, { kind: 'status' | 'note' | 'card' | 'underway' }> =>
  b.kind === 'status' || b.kind === 'note' || b.kind === 'card' || b.kind === 'underway'

const treeOf = (b: Block) => ('tree' in b ? b.tree : undefined)
const pathOf = (b: Block) => ('path' in b ? b.path : undefined)
const strokesOf = (b: Block) => [treeOf(b), pathOf(b)]

/** Whether a block's place in the Status tree changes: its depth, its connectors or its path. */
export const isReshaped = (was: Block, b: Block): boolean =>
  isTreeKind(was) &&
  isTreeKind(b) &&
  was.kind === b.kind &&
  (was.depth !== b.depth || JSON.stringify(strokesOf(was)) !== JSON.stringify(strokesOf(b)))

/**
 * `was` at the place in the Status tree `b` has, so a line that keeps its last words for now takes its new connectors in
 * the draw the lines it joins take theirs.
 */
export const reshapedAs = (was: Block, b: Block): Block =>
  isReshaped(was, b) && isTreeKind(was) && isTreeKind(b)
    ? ({ ...was, depth: b.depth, tree: treeOf(b), path: pathOf(b) } as Block)
    : was

/**
 * Whether a block in the Status tree keeps its last form, `was`, in this draw, in place of `b`: while a block that
 * leaves holds its space (`isHolding`), a block whose place in the tree changes waits, so its connectors move once the
 * leaving lines fade.
 */
export const holdsShape = (was: Block, b: Block, isHolding: boolean): boolean => isHolding && isReshaped(was, b)
