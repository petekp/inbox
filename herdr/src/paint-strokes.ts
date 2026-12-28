import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { Block } from './blocks'
import { runsIn, runsOn, stepOf } from './stroke-columns'
import type { Column } from './stroke-columns'
import type { Fade, StrokeFades } from './paint-stroke-fades'
import { EDGE, LINE_HEIGHT, SMALL_GAP, flatten, mixInto } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { isOnCards } from './paint-frame'

/** What a stroke takes from the draw: the theme's colors, the nesting step, and the fill it runs over, if any. */
type StrokePaint = Pick<Paint, 't' | 'step' | 'edge'> & { under?: Theme[keyof Theme] }
import { HEIGHT_SPRING } from '../../core/view/springs'

/**
 * The nesting connectors' color: the text mixed into the panel's background at the Codex tab's `--tree-line`
 * share, or into `under`, laid over the panel's background, where a connector runs through a box that has a translucent color of
 * its own, as a selected row's.
 */
const TREE_LINE_SHARE = 0.2
export const lineColor = (t: Theme, under: Theme[keyof Theme] = t.background) =>
  mixInto(t.foreground, flatten(under, t.background), TREE_LINE_SHARE)

/** Where a nesting column at depth 0 runs, in a list whose text starts at `EDGE`. */
const COLUMN_X = EDGE + 4

/** How far the strokes draw in from that place in a list whose text starts at `p.edge`. */
const strokeInsetOf = (p: Pick<Paint, 'edge'>): number => p.edge - EDGE

/**
 * Column `c` from `top`, down to `height` or to the end of its box, named `id` so its fade keeps its state. Its left
 * edge springs, so a column that keeps its name while its row's nesting changes slides with the row.
 */
function lineEl(id: string, c: Column, top: number, height: number | null, p: StrokePaint, fade: Fade): Element {
  const el = div()
    .id(id)
    .absolute()
    .left(strokeInsetOf(p) + COLUMN_X + c.depth * p.step)
    .spring('left', HEIGHT_SPRING)
    .top(top)
    .w(1)
    .border_l_1()
    .border_color(lineColor(p.t, p.under))
  const sized = height === null ? el.bottom(0) : el.h(height)

  return fade(sized, id)
}

/**
 * When each block's content starts to fade in, from `starts`, when each block's own box is nearly open, or null for one
 * that does not wait for its space. Blocks that wait and that a column joins one to the next start to fade in when the
 * last of them would, so they fade in together, and a short line's connector never shows while the taller line it joins
 * is still hidden, nor a line that turned back before the one a column joins it to, whose new box opens a draw later. A
 * block that has left (`hasLeft`), once its box has shut, is no block between them, as the copy a moved line leaves
 * behind.
 */
export function joinedStarts(
  blocks: Block[],
  passing: Column[][],
  starts: (number | null)[],
  hasLeft: boolean[],
): (number | null)[] {
  const depths = (cs: Column[], i: number) => new Set([...cs, ...(passing[i] ?? [])].map(c => c.depth))
  const isJoined = (j: number, i: number) => {
    const above = blocks[j]
    const b = blocks[i]
    if (!above || !b || starts[j] == null || starts[i] == null) return false
    const ons = depths(runsOn(above), j)

    return [...depths(runsIn(b), i)].some(d => ons.has(d))
  }
  const out: (number | null)[] = blocks.map(() => null)
  let run: number[] = []
  const endRun = () => {
    const lastStart = Math.max(...run.map(j => starts[j] ?? -Infinity))
    for (const j of run) out[j] = starts[j] == null ? null : lastStart
    run = []
  }
  for (const i of blocks.keys()) {
    if (hasLeft[i]) continue
    const last = run.at(-1)
    if (last === undefined || !isJoined(last, i)) endRun()
    run.push(i)
  }
  endRun()

  return out
}

/** How far a nesting column reaches beside a block: to its end, to the arm, or from `lowerFrom` down. */
type Reach = { toEnd: boolean; toArm: boolean; lowerFrom: number | null }

/**
 * A column drawn across the space of block `b`, drawn under `key`, which the column joins from above. It is named for
 * the step `contentStrokeEls` names the block's strokes at its depth.
 */
export const spaceColumnEl = (key: string, b: Block, c: Column, f: StrokeFades, p: StrokePaint): Element =>
  lineEl(`space column ${key} ${stepOf(b, c.depth)}`, c, 0, null, p, f.above(c.depth))

/**
 * The nesting connectors beside a block's content, each in the column under the marks of rows at its depth. An arm
 * starts a pixel right of its column, and a column that ends at an arm takes the arm's row, so no two strokes cover the
 * same pixel. An arm fades as `f.arm` says: with the column it meets above the block's first line, so it never shows
 * without its column, or with its row where that column does not fade or while the row waits for its space.
 * A column fades above and below the block's first line as `f` says, split at the arm where the two differ. `top` is
 * the block's padding above its first line. Each stroke is named for the block's `key`, its step (`stepOf`) and its
 * part, never for the row or column it serves, so a line keeps its name, and the state of its fade, while what it joins
 * changes.
 * Each depth draws one upper and one lower part, the reach of every stroke at that depth, and a part it lacks hidden
 * at no height, so it is there to fade in when it shows.
 */
export function contentStrokeEls(
  key: string,
  b: Block,
  top: number,
  paint: StrokePaint,
  f: StrokeFades,
  passes: Column[],
  feeds: Column[],
): Element[] {
  const tree = 'tree' in b ? (b.tree ?? []) : []
  const armAt = Math.round(top + LINE_HEIGHT / 2)
  /** Where a line leaving the block's first line downward starts: under the line. */
  const downFrom = top + LINE_HEIGHT
  const isOnFill = isOnCards(paint) && 'isSelected' in b && b.isSelected
  const p = isOnFill ? { ...paint, under: paint.t.selected } : paint
  const reaches = new Map<number, Reach>()
  const reachOf = (c: Column): Reach => {
    const r = reaches.get(c.depth) ?? { toEnd: false, toArm: false, lowerFrom: null }
    reaches.set(c.depth, r)

    return r
  }
  const reachWhole = (c: Column) => void (reachOf(c).toEnd = true)
  const reachBelow = (c: Column) => {
    const r = reachOf(c)
    r.lowerFrom = Math.min(r.lowerFrom ?? Infinity, downFrom)
  }
  const arms = tree.flatMap(({ depth, is }): Element[] => {
    const c = { depth }
    if (is === 'down') reachBelow(c)
    else if (is === 'last') reachOf(c).toArm = true
    else reachWhole(c)
    if (is === 'down' || is === 'past') return []

    const id = `stroke ${key} arm ${stepOf(b, depth)}`
    const arm = div()
      .id(id)
      .absolute()
      .left(strokeInsetOf(p) + COLUMN_X + depth * p.step + 1)
      .spring('left', HEIGHT_SPRING)
      .top(armAt)
      .w(p.step - (COLUMN_X - EDGE) - 1 - SMALL_GAP)
      .spring('width', HEIGHT_SPRING)
      .h(1)
      .border_t_1()
      .border_color(lineColor(p.t, p.under))

    return [f.arm(depth)(arm, id)]
  })
  passes.forEach(reachWhole)
  feeds.forEach(reachBelow)
  const columnEls = [...reaches].flatMap(([depth, r]): Element[] => {
    const c = { depth }
    const isSplit = f.above(depth) !== f.below(depth)
    const hasUpper = r.toEnd || r.toArm
    const upperHeight = r.toEnd && !isSplit ? null : hasUpper ? armAt + 1 : 0
    const lowerFrom = r.toEnd ? armAt + 1 : (r.lowerFrom ?? armAt + 1)
    const lowerHeight = r.toEnd ? (isSplit ? null : 0) : r.lowerFrom === null ? 0 : null
    const hasLower = r.toEnd || r.lowerFrom !== null
    const id = (part: 'top' | 'bottom') => `stroke ${key} column ${stepOf(b, depth)} ${part}`

    return [
      lineEl(id('top'), c, hasUpper ? 0 : armAt + 1, upperHeight, p, hasUpper ? f.above(depth) : f.lacked),
      lineEl(id('bottom'), c, lowerFrom, lowerHeight, p, hasLower ? f.below(depth) : f.lacked),
    ]
  })

  return [...columnEls, ...arms]
}
