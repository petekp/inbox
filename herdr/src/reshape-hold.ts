import type { Block } from './blocks'

/** The blocks that hang in the Status tree: a line, a note such as "+ 2 more" under a subject's children, and a project or session on one line on All. */
const isTreeKind = (b: Block): b is Extract<Block, { kind: 'status' | 'note' | 'work' }> =>
  b.kind === 'status' || b.kind === 'note' || b.kind === 'work'

const treeOf = (b: Block) => ('tree' in b ? b.tree : undefined)

/** Whether a block's place in the Status tree changes: its depth or its connectors. */
export const isReshaped = (was: Block, b: Block): boolean =>
  isTreeKind(was) &&
  isTreeKind(b) &&
  was.kind === b.kind &&
  (was.depth !== b.depth || JSON.stringify(treeOf(was)) !== JSON.stringify(treeOf(b)))

/**
 * `was` at the place in the Status tree `b` has, so a line that keeps its last words for now takes its new connectors in
 * the draw the lines it joins take theirs.
 */
export const reshapedAs = (was: Block, b: Block): Block =>
  isReshaped(was, b) && isTreeKind(was) && isTreeKind(b) ? ({ ...was, depth: b.depth, tree: treeOf(b) } as Block) : was

/** Whether an empty tab's words move to the middle of the list, since the last project under them goes. */
const losesList = (was: Block, b: Block): boolean =>
  was.kind === 'empty' && b.kind === 'empty' && was.isOverList === true && b.isOverList !== true

/**
 * Whether a block keeps its last form, `was`, in this draw, in place of `b`, while a block that leaves holds its space
 * (`isHolding`): one whose place in the Status tree changes, so its connectors move once the leaving lines fade, and an
 * empty tab's words as they move to the middle, so they don't push the last project down as it fades.
 */
export const holdsShape = (was: Block, b: Block, isHolding: boolean): boolean =>
  isHolding && (isReshaped(was, b) || losesList(was, b))
