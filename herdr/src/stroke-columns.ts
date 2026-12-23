import type { Block } from './blocks'
import type { PathLine } from '../../core/view/status-path'

/** A column a stroke takes at `depth`, dashed where it is the path's line into the milestone that reads next. */
export type Column = { depth: number; isDashed: boolean }

export const pathColumn = (line: PathLine): Column[] =>
  line === null ? [] : [{ depth: 0, isDashed: line === 'to-next' }]

/**
 * The path's line a block's strokes run on, and the depths of the nesting columns they run on, from above it (`by` -1)
 * or to below it (`by` 1).
 */
function sideOf(b: Block, by: 1 | -1): { line: PathLine; depths: number[] } {
  const path = 'path' in b ? b.path : undefined
  const tree = 'tree' in b ? (b.tree ?? []) : []
  const line = path === undefined ? null : path.is === 'work' ? path.line : by === 1 ? path.below : path.above
  const isRun = (is: string) => is === 'past' || is === 'mid' || (by === 1 ? is === 'down' : is === 'last')

  return { line, depths: tree.filter(s => isRun(s.is)).map(s => s.depth) }
}

const columnsOf = (b: Block, by: 1 | -1): Column[] => {
  const { line, depths } = sideOf(b, by)

  return [...pathColumn(line), ...depths.map(depth => ({ depth, isDashed: false }))]
}

/** The columns a block's strokes run in on from above it. */
export const runsIn = (b: Block): Column[] => columnsOf(b, -1)

/** The columns a block's strokes run on to below it. */
export const runsOn = (b: Block): Column[] => columnsOf(b, 1)

/**
 * The step a stroke at `depth` names in block `b`: how many nesting steps above the block's row it runs, for a row
 * that nests. When Remove or Undo on the goal changes a row's nesting, its row and the connectors it hangs from move
 * by the same step, so each line keeps its name and slides with the row, as the row's text does (`statusEl`).
 */
export const stepOf = (b: Block, depth: number): number => ('depth' in b ? b.depth - depth : depth)

/**
 * Whether `b`'s strokes at `depth`, above its first line (`by` -1) or below it (`by` 1), lose a line in `next`, a
 * later form of the block: the path's line, or a nesting column of the same step, which keeps its name.
 */
export function losesAt(b: Block, next: Block, depth: number, by: 1 | -1): boolean {
  const was = sideOf(b, by)
  const now = sideOf(next, by)
  const isPathLost = depth === 0 && was.line !== null && now.line === null
  const steps = new Set(now.depths.map(d => stepOf(next, d)))

  return isPathLost || was.depths.some(d => d === depth && !steps.has(stepOf(b, d)))
}

export const depthOf = (b: Block): number => ('depth' in b ? b.depth : 0)

/** Whether a block's own mark or arm meets the column at `depth`, so the column ends or branches there. */
export function meetsAt(b: Block, depth: number): boolean {
  const tree = 'tree' in b ? (b.tree ?? []) : []
  const isMilestone = 'path' in b && b.path?.is === 'milestone'

  return (isMilestone && depth === 0) || tree.some(s => s.depth === depth && s.is !== 'past')
}

/** For each index, the nearest index above it and below it where `is` holds, in one pass each way. */
function nearestAround(is: boolean[]): { above: (number | undefined)[]; below: (number | undefined)[] } {
  const above: (number | undefined)[] = []
  const below: (number | undefined)[] = []
  let last: number | undefined
  for (const [j, isHere] of is.entries()) {
    above.push(last)
    if (isHere) last = j
  }
  last = undefined
  for (let j = is.length - 1; j >= 0; j--) {
    below[j] = last
    if (is[j]) last = j
  }

  return { above, below }
}

/**
 * The columns that run past each block where its own strokes do not run on below it: those the nearest block above
 * runs on, or has running past it, and the nearest block below runs in. A block nested deeper than a column, with no
 * stroke in it, is no nearest block for that column. A block between them that enters or leaves, as the Later label
 * or a last row whose column ends at its arm, then keeps the column whole across its gliding box, and so does each
 * row nested under the row above it. A block whose box is shutting is no neighbor. A column that only starts at a
 * shutting block, as at a moved row's old copy above its delegates, still runs past it, since the stroke that starts there leaves with the block.
 */
export function passingOf(blocks: Block[], isShut: (b: Block) => boolean): Column[][] {
  const ins = blocks.map(runsIn)
  const ons = blocks.map(runsOn)
  const depths = [...new Set([...ins, ...ons].flat().map(c => c.depth))]
  const out: Column[][] = []
  const has = (cs: Column[] | undefined, depth: number) => cs?.some(c => c.depth === depth) === true
  const isNearest = (j: number, depth: number) => {
    const b = blocks[j]
    if (!b || b.kind === 'gap' || isShut(b)) return false

    return depthOf(b) <= depth || meetsAt(b, depth) || has(ins[j], depth) || has(ons[j], depth)
  }
  const isShutAt = blocks.map(isShut)
  const nearest = depths.map(depth => nearestAround(blocks.map((_, j) => isNearest(j, depth))))
  for (const i of blocks.keys()) {
    out.push(
      depths.flatMap((depth, d) => {
        const from = nearest[d]?.above[i]
        const into = nearest[d]?.below[i]
        const isStartOnly = isShutAt[i] === true && !has(ins[i], depth)
        const isOwnLine = has(ons[i], depth) && !isStartOnly
        if (isOwnLine || from === undefined || into === undefined || !has(ins[into], depth)) return []
        const c = [...(ons[from] ?? []), ...(out[from] ?? [])].find(o => o.depth === depth)

        return c ? [c] : []
      }),
    )
  }

  return out
}
