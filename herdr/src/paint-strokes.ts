import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import type { Block, PathSide } from './blocks'
import { depthOf, losesAt, meetsAt, pathColumn, runsIn, runsOn, stepOf } from './stroke-columns'
import type { Column } from './stroke-columns'
import { EDGE, LINE_HEIGHT, NEST, SMALL_GAP, flatten, mixInto } from './paint-theme'
import type { Theme } from './paint-theme'
import { HEIGHT_SPRING } from '../../core/view/springs'

/**
 * The path's line and the nesting connectors: the text mixed into the panel's background at the Codex tab's `--tree-line`
 * share, or into `under`, laid over the panel's background, where a connector runs through a box that has a translucent color of
 * its own, as a selected row's.
 */
const TREE_LINE_SHARE = 0.2
export const lineColor = (t: Theme, under: Theme[keyof Theme] = t.background) =>
  mixInto(t.foreground, flatten(under, t.background), TREE_LINE_SHARE)

/** Where the path's line runs: under the middle of a milestone's mark. */
export const PATH_X = EDGE + 4

/**
 * Column `c` from `top`, down to `height` or to the end of its box, named `id` so its fade keeps its state. Its left
 * edge springs, so a column that keeps its name while its row's nesting changes slides with the row.
 */
function lineEl(id: string, c: Column, top: number, height: number | null, t: Theme, fade: Fade): Element {
  const el = div()
    .id(id)
    .absolute()
    .left(PATH_X + c.depth * NEST)
    .spring('left', HEIGHT_SPRING)
    .top(top)
    .w(1)
    .border_l_1()
    .border_color(lineColor(t))
  const sized = height === null ? el.bottom(0) : el.h(height)

  return fade(c.isDashed ? sized.border_dashed() : sized, id)
}

/** The path's column, solid. */
const PATH: Column = { depth: 0, isDashed: false }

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

/** Gives the element named `id` a block's fade, or leaves it as it is. */
type Fade = (el: Element, id: string) => Element

/**
 * A fade at a set opacity: 1 for a column that never fades, 0 for a column of a block that has left, where the column no
 * longer joins two blocks.
 */
type Still = (opacity: number) => Fade

/** The fade of a column whose line goes once a hold ends, or `otherwise` for a column it has not drawn yet. */
type Goes = (el: Element, id: string, otherwise: Fade, isFollowing: boolean) => Element

/**
 * The fade each part of a block's strokes takes: its arms take the block's own, and a column, above the block's first
 * line or below it, takes the fade of the block it joins there.
 */
type StrokeFades = { own: Fade; above: (depth: number) => Fade; below: (depth: number) => Fade; none: Fade }

/**
 * Where a column runs from a block, up or down: to a block that stays, or to the block that enters or leaves where it
 * ends, `end`, past `first`, the nearest such block it passes, and whether a block it runs into loses it once a
 * leaving block stops holding its space (`isCut`), and the block whose stroke it joins where it ends (`meets`).
 */
type ColumnReach = { stays: boolean; first: number | null; end: number | null; isCut: boolean; meets: number | null }

/**
 * What a block of the list is to its strokes: whether it enters or leaves, whether it leaves, whether its box is shut,
 * whether it has left, whether its content hides, as it does while it leaves or while it enters and waits for its space, and the form it
 * takes once a leaving block stops holding its space, while it keeps its last form until then (`reshapesTo`).
 */
type StrokeMove = {
  isMoving: boolean
  isLeaving: boolean
  isShut: boolean
  isGone: boolean
  isHiding: boolean
  was: Block | null
  reshapesTo: Block | null
}

/**
 * Who each block's strokes fade with, so a connector shows only while both things it joins show. Up and down, a column
 * joins the nearest block that stays or where it ends. It runs past a row that stays nested beside it, a block that has
 * left, and a block that enters or leaves while the column runs on below it, as the path runs past a subject's mark. A
 * column from a block whose box takes room, open or shutting as the block leaves, runs past a block whose box is shut,
 * as one that waits to enter while another holds its space, since that block takes no room, and ends there only when
 * no open block carries the column past it. A column
 * whose two ends stay never fades, so it stays whole past a block that comes or goes, unless one end gained it since it
 * was drawn without it (`was`): then it fades with the first block it runs past that moves, or with the end that moves.
 * Otherwise it fades along its whole way with an end that enters or leaves: the upper end whose content hides, as while
 * it leaves or waits for its space, else the upper end. So a fold's rows fade with the column from their parent, and a
 * column stays whole past a copy that has left while both its ends show. A column of a block that has left that no
 * longer joins two blocks hides at once, since its content has already faded. A line held in its last form while a
 * leaving block holds its space, whether it stays or moves, loses the columns its new form lacks (`reshapesTo`) once
 * the hold ends. Such a column, and one that runs into it, fades with a block that leaves while one carries it, and
 * then fades out and stays out (`goes`), never back in. A moving block's lost column instead takes the fade of the
 * stroke it joins, which it follows down and never back up, so the two fade as one connector.
 */
export function strokeFadesOf(
  blocks: Block[],
  passing: Column[][],
  moves: StrokeMove[],
  fades: Fade[],
  still: Still,
  goes: Goes,
): StrokeFades[] {
  const none = still(1)
  const hidden = still(0)
  const depths = (cs: Column[], i: number) => new Set([...cs, ...(passing[i] ?? [])].map(c => c.depth))
  const ins = blocks.map((b, i) => depths(runsIn(b), i))
  const ons = blocks.map((b, i) => depths(runsOn(b), i))
  const isPassed = (j: number, depth: number) => {
    const b = blocks[j]

    return b !== undefined && ins[j]?.has(depth) === true && ons[j]?.has(depth) === true && !meetsAt(b, depth)
  }
  const isGainedAt = (j: number, depth: number, by: 1 | -1) => {
    const b = blocks[j]
    const was = moves[j]?.was
    const has = (x: Block) => (by === 1 ? runsOn(x) : runsIn(x)).some(c => c.depth === depth)

    return b !== undefined && was != null && has(b) && !has(was)
  }
  const isLostAt = (j: number, depth: number, by: 1 | -1) => {
    const b = blocks[j]
    const next = moves[j]?.reshapesTo

    return b !== undefined && next != null && losesAt(b, next, depth, by)
  }
  const takesRoom = (i: number) => !moves[i]?.isShut || moves[i]?.isGone === true
  const reach = (i: number, depth: number, by: 1 | -1): ColumnReach => {
    let first: number | null = null
    let shut: number | null = null
    let isCut = false
    for (let j = i + by; j >= 0 && j < blocks.length; j += by) {
      const move = moves[j]
      if (move?.isGone) continue
      const isRunInto = (by === 1 ? ins[j] : ons[j])?.has(depth) === true
      if (move?.isShut && takesRoom(i)) {
        if (isRunInto) shut ??= j
        continue
      }
      if (!isRunInto) break
      isCut ||= isLostAt(j, depth, by === 1 ? -1 : 1)
      if (!move?.isMoving && !isPassed(j, depth)) {
        const isGained = isGainedAt(i, depth, by) || isGainedAt(j, depth, by === 1 ? -1 : 1)
        const isShownHere = moves[i]?.isMoving === true && !moves[i]?.isGone
        const comesWith = first ?? (isShownHere ? i : null)

        return isGained && comesWith !== null
          ? { stays: false, first, end: comesWith, isCut, meets: j }
          : { stays: true, first, end: null, isCut, meets: j }
      }
      if (!move?.isMoving) continue
      first ??= j
      if (!(by === 1 ? ons[j] : ins[j])?.has(depth)) return { stays: false, first, end: j, isCut, meets: j }
    }

    return first === null && shut !== null
      ? { stays: false, first: shut, end: shut, isCut, meets: shut }
      : { stays: false, first, end: null, isCut, meets: null }
  }
  const joinsAt = (r: ColumnReach): number | null | undefined => (r.stays ? null : (r.end ?? undefined))
  /** The fade of the upper end among `ends` whose content hides, else of the upper end, where null is an end that stays. */
  const shownLast = (ends: (number | null)[]): Fade => {
    const moving = ends.filter(j => j !== null)
    const end = moving.find(j => moves[j]?.isHiding) ?? moving[0]

    return end === undefined ? none : (fades[end] ?? none)
  }

  const leavingFades = new Set(fades.filter((_, j) => moves[j]?.isLeaving))
  /** The fade a column that is lost or cut takes: `fade`, the one it would take, while a block that leaves carries it. */
  const fadesOut = (fade: Fade): Fade => (leavingFades.has(fade) ? fade : (el, id) => goes(el, id, fade, false))
  /**
   * The fade a lost column of a moving block takes: that of the stroke it joins where it meets a block, above or below,
   * at the end whose content hides, else the upper end, which it follows down and never back up. Null when it meets
   * none.
   */
  const joinedFade = (up: ColumnReach | null, down: ColumnReach | null, depth: number): Fade | null => {
    const upAt = up?.meets ?? null
    const downAt = down?.meets ?? null
    const ends = [
      upAt !== null ? { j: upAt, fade: () => base[upAt]?.below(depth) } : null,
      downAt !== null ? { j: downAt, fade: () => base[downAt]?.above(depth) } : null,
    ].filter(e => e !== null)
    const end = ends.find(e => moves[e.j]?.isHiding) ?? ends[0]
    const fade = end?.fade()
    if (fade === undefined) return null

    return leavingFades.has(fade) ? fade : (el, id) => goes(el, id, fade, true)
  }

  const base: StrokeFades[] = blocks.map((_, i) => {
    const own = fades[i] ?? none
    if (moves[i]?.isMoving) {
      const off = moves[i]?.isGone ? hidden : own
      const side = (depth: number): Fade => {
        const hasIn = ins[i]?.has(depth) === true
        const hasOn = ons[i]?.has(depth) === true
        const isThrough = hasIn && hasOn
        if (moves[i]?.isGone && !isThrough) return off
        const up = hasIn ? reach(i, depth, -1) : null
        const down = hasOn ? reach(i, depth, 1) : null
        const above = up ? joinsAt(up) : i
        const below = down ? joinsAt(down) : i
        const fade = above === undefined || below === undefined ? off : shownLast([above, below])

        const isLost = isLostAt(i, depth, -1) || isLostAt(i, depth, 1)

        return isLost || up?.isCut || down?.isCut ? fadesOut(fade) : fade
      }

      return { own, above: side, below: side, none }
    }
    const endOf = (depth: number, by: 1 | -1) => {
      const { stays, first, end } = reach(i, depth, by)

      return stays ? null : (end ?? first)
    }
    const side = (by: 1 | -1) => (depth: number) =>
      isPassed(i, depth) ? shownLast([endOf(depth, -1), endOf(depth, 1)]) : shownLast([endOf(depth, by)])

    const isCut = (depth: number, by: 1 | -1) =>
      isLostAt(i, depth, by) ||
      reach(i, depth, by).isCut ||
      (isPassed(i, depth) && reach(i, depth, by === 1 ? -1 : 1).isCut)
    const kept = (by: 1 | -1) => (depth: number) => (isCut(depth, by) ? fadesOut(side(by)(depth)) : side(by)(depth))

    return { own, above: kept(-1), below: kept(1), none }
  })

  return base.map((fadesHere, i) => {
    if (!moves[i]?.isMoving || moves[i]?.isGone) return fadesHere
    const side = (depth: number): Fade => {
      const isLost = isLostAt(i, depth, -1) || isLostAt(i, depth, 1)
      if (!isLost) return fadesHere.above(depth)
      const up = ins[i]?.has(depth) ? reach(i, depth, -1) : null
      const down = ons[i]?.has(depth) ? reach(i, depth, 1) : null

      return joinedFade(up, down, depth) ?? fadesHere.above(depth)
    }

    return { ...fadesHere, above: side, below: side }
  })
}

/**
 * The columns a parent that stays runs down to rows that leave, once its own form has lost them, as a fold shuts: those
 * the next block, while it leaves, runs in under the parent's mark.
 */
export function feedsOf(blocks: Block[], moves: StrokeMove[]): Column[][] {
  return blocks.map((b, i) => {
    if (moves[i]?.isMoving || moves[i]?.isGone) return []
    let next = i + 1
    while (moves[next]?.isGone === true) next++
    const below = blocks[next]
    if (!below || !moves[next]?.isMoving) return []
    const depth = depthOf(b)
    const own = new Set(runsOn(b).map(c => c.depth))

    return runsIn(below).filter(c => c.depth === depth && !c.isDashed && !own.has(c.depth))
  })
}

/** How far a nesting column reaches beside a block: to its end, to the arm, or from `lowerFrom` down. */
type Reach = { isDashed: boolean; toEnd: boolean; toArm: boolean; lowerFrom: number | null }

/**
 * A column drawn across the space of block `b`, drawn under `key`, which the column joins from above. It is named as
 * `contentStrokeEls` names the block's strokes at its depth, so a column that turns from a nesting column into the
 * path's line, or back, is a new line in the space too, as it is in the block.
 */
export const spaceColumnEl = (key: string, b: Block, c: Column, f: StrokeFades, t: Theme): Element => {
  const isPathLine = c.depth === 0 && 'path' in b && b.path !== undefined
  const id = isPathLine ? `space path ${key}` : `space column ${key} ${stepOf(b, c.depth)}`

  return lineEl(id, c, 0, null, t, f.above(c.depth))
}

/**
 * The path's line and the nesting connectors beside a block's content, each in the column under the marks of rows at
 * its depth, the column the path's line takes at depth 0. An arm starts a pixel right of its column, and a column that
 * ends at an arm takes the arm's row, so no two strokes cover the same pixel. An arm fades with the column it meets,
 * above the block's first line, or with its row where that column does not fade, so it never shows without its column.
 * A column fades above and below the block's first line as `f` says, split at the arm where the two differ. `top` is
 * the block's padding above its first line. Each stroke is named for the block's `key`, its step (`stepOf`) and its
 * part, never for the row or column it serves, so a line keeps its name, and the state of its fade, while what it joins
 * changes.
 * Each depth draws one upper and one lower part, the reach of every stroke at that depth, and a part it lacks at no
 * height, so it is there to fade when it shows.
 */
export function contentStrokeEls(
  key: string,
  b: Block,
  top: number,
  t: Theme,
  f: StrokeFades,
  passes: Column[],
  feeds: Column[],
): Element[] {
  const path = 'path' in b ? b.path : undefined
  const tree = 'tree' in b ? (b.tree ?? []) : []
  const armAt = Math.round(top + LINE_HEIGHT / 2)
  const idOf = (name: string, part: 'top' | 'bottom' | 'arm') => `stroke ${key} ${name} ${part}`
  const upper = (c: Column, name: string, height: number): Element =>
    lineEl(idOf(name, 'top'), c, 0, height, t, f.above(c.depth))
  const lower = (c: Column, name: string, from: number): Element =>
    lineEl(idOf(name, 'bottom'), c, from, null, t, f.below(c.depth))
  const whole = (c: Column, name: string): Element[] => {
    const isSplit = f.above(c.depth) !== f.below(c.depth)
    const abovePart = lineEl(idOf(name, 'top'), c, 0, isSplit ? armAt + 1 : null, t, f.above(c.depth))
    const belowPart = lineEl(idOf(name, 'bottom'), c, armAt + 1, isSplit ? null : 0, t, f.below(c.depth))

    return [abovePart, belowPart]
  }
  const below = (c: Column, name: string): Element => lower(c, name, top + LINE_HEIGHT)
  const lacking = (part: 'top' | 'bottom'): Element =>
    lineEl(idOf('path', part), PATH, armAt + 1, 0, t, part === 'top' ? f.above(0) : f.below(0))
  const pathEls = (side: PathSide): Element[] => {
    if (side.is === 'work') {
      const [line] = pathColumn(side.line)
      return line ? whole(line, 'path') : [lacking('top'), lacking('bottom')]
    }
    const [above] = pathColumn(side.above)
    const [under] = pathColumn(side.below)

    return [above ? upper(above, 'path', top) : lacking('top'), under ? below(under, 'path') : lacking('bottom')]
  }
  const reaches = new Map<number, Reach>()
  const reachOf = (c: Column): Reach => {
    const r = reaches.get(c.depth) ?? { isDashed: true, toEnd: false, toArm: false, lowerFrom: null }
    r.isDashed &&= c.isDashed
    reaches.set(c.depth, r)

    return r
  }
  const reachWhole = (c: Column) => void (reachOf(c).toEnd = true)
  const reachBelow = (c: Column) => {
    const r = reachOf(c)
    r.lowerFrom = Math.min(r.lowerFrom ?? Infinity, top + LINE_HEIGHT)
  }
  const armFade = (depth: number): Fade => (f.above(depth) === f.none ? f.own : f.above(depth))
  const arms = tree.flatMap(({ depth, is }): Element[] => {
    const c = { depth, isDashed: false }
    if (is === 'down') reachBelow(c)
    else if (is === 'last') reachOf(c).toArm = true
    else if (is !== 'arm') reachWhole(c)
    if (is === 'down' || is === 'past') return []

    const id = `stroke ${key} arm ${stepOf(b, depth)}`
    const arm = div()
      .id(id)
      .absolute()
      .left(PATH_X + depth * NEST + 1)
      .spring('left', HEIGHT_SPRING)
      .top(armAt)
      .w(NEST - (PATH_X - EDGE) - 1 - SMALL_GAP)
      .h(1)
      .border_t_1()
      .border_color(lineColor(t))

    return [armFade(depth)(arm, id)]
  })
  passes.forEach(reachWhole)
  feeds.forEach(reachBelow)
  const columnEls = [...reaches].flatMap(([depth, r]): Element[] => {
    const c = { depth, isDashed: r.isDashed }
    const isSplit = f.above(depth) !== f.below(depth)
    const hasUpper = r.toEnd || r.toArm
    const upperHeight = r.toEnd && !isSplit ? null : hasUpper ? armAt + 1 : 0
    const lowerFrom = r.toEnd ? armAt + 1 : (r.lowerFrom ?? armAt + 1)
    const lowerHeight = r.toEnd ? (isSplit ? null : 0) : r.lowerFrom === null ? 0 : null
    const id = (part: 'top' | 'bottom') => `stroke ${key} column ${stepOf(b, depth)} ${part}`

    return [
      lineEl(id('top'), c, hasUpper ? 0 : armAt + 1, upperHeight, t, f.above(depth)),
      lineEl(id('bottom'), c, lowerFrom, lowerHeight, t, f.below(depth)),
    ]
  })

  return [...(path ? pathEls(path) : []), ...columnEls, ...arms]
}
