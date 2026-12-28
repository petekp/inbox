import type { Element } from 'gpui-kit'
import type { Block } from './blocks'
import type { RowMotion } from './motion'
import { depthOf, losesAt, meetsAt, runsIn, runsOn } from './stroke-columns'
import type { Column } from './stroke-columns'

/** Gives the element named `id` a block's fade, or leaves it as it is. */
export type Fade = (el: Element, id: string) => Element

/**
 * A fade at a set opacity: 1 for a column that never fades, 0 for a column of a block that has left, where the column no
 * longer joins two blocks.
 */
type Still = (opacity: number) => Fade

/** The fade of a column whose line goes once a hold ends, or `otherwise` for a column it has not drawn yet. */
type Goes = (el: Element, id: string, otherwise: Fade, isFollowing: boolean) => Element

/**
 * The fade each part of a block's strokes takes: a column, above the block's first line or below it, takes the fade of
 * the block it joins there, and an arm at a depth takes the fade of the column above it there, or the block's own where
 * that column does not fade or while the block waits for its space.
 */
export type StrokeFades = {
  own: Fade
  above: (depth: number) => Fade
  below: (depth: number) => Fade
  arm: (depth: number) => Fade
  none: Fade
  /** A part the block lacks: hidden, so that once the block gains it, it comes in with the block it joins. */
  lacked: Fade
}

/**
 * Where a column runs from a block, up or down: to a block that stays, or to the block that enters or leaves where it
 * ends, `end`, past `first`, the nearest such block it passes, and whether a block it runs into loses it once a
 * leaving block stops holding its space (`isCut`), and the block whose stroke it joins where it ends (`meets`).
 */
type ColumnReach = {
  stays: boolean
  first: number | null
  end: number | null
  isCut: boolean
  meets: number | null
  isOnlyLeft: boolean
}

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

export const strokeMovesOf = (blocks: Block[], motion: ReadonlyMap<string, RowMotion>): StrokeMove[] =>
  blocks.map(b => {
    const m = motion.get(b.id)
    const isMoving = m?.box != null
    const isLeaving = m?.state === 'leaving'

    return {
      isMoving,
      isLeaving: isMoving && isLeaving,
      isShut: m?.box === 'shut',
      isGone: isMoving && isLeaving && m.box === 'shut',
      isHiding: isMoving && (isLeaving || m.waitsForSpace),
      was: m?.reshapedFrom ?? null,
      reshapesTo: m?.reshapesTo ?? null,
    }
  })

/**
 * Who each block's strokes fade with, so a connector shows only while both things it joins show. Up and down, a column
 * joins the nearest block that stays or where it ends. It runs past a row that stays nested beside it, a block that has
 * left, and a block that enters or leaves while the column runs on below it, as a column runs past a subject's mark. A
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
 * stroke it joins, which it follows down and never back up, so the two fade as one connector. A moving block's column
 * that runs past other moving blocks and ends at none fades with the first it passes, not its own block. A column that
 * reaches only blocks that have left joins nothing, so it stays hidden. An arm takes its row's own fade while the
 * row waits for its space, its box shut, so it never shows over the row. A leaving row's arm keeps the column's fade
 * until the row has left, and then hides, so a column that a move above starts to show again never brings it back.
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

    return b !== undefined && was != null && losesAt(b, was, depth, by)
  }
  const isLostAt = (j: number, depth: number, by: 1 | -1) => {
    const b = blocks[j]
    const next = moves[j]?.reshapesTo

    return b !== undefined && next != null && losesAt(b, next, depth, by)
  }
  const takesRoom = (i: number) => !moves[i]?.isShut || moves[i]?.isGone === true
  const walk = (i: number, depth: number, by: 1 | -1): ColumnReach => {
    let first: number | null = null
    let shut: number | null = null
    let isCut = false
    let isLeftBehind = false
    for (let j = i + by; j >= 0 && j < blocks.length; j += by) {
      const move = moves[j]
      if (move?.isGone) {
        isLeftBehind ||= (by === 1 ? ins[j] : ons[j])?.has(depth) === true
        continue
      }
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
          ? { stays: false, first, end: comesWith, isCut, meets: j, isOnlyLeft: false }
          : { stays: true, first, end: null, isCut, meets: j, isOnlyLeft: false }
      }
      if (!move?.isMoving) continue
      first ??= j
      if (!(by === 1 ? ons[j] : ins[j])?.has(depth))
        return { stays: false, first, end: j, isCut, meets: j, isOnlyLeft: false }
    }

    return first === null && shut !== null
      ? { stays: false, first: shut, end: shut, isCut, meets: shut, isOnlyLeft: false }
      : { stays: false, first, end: null, isCut, meets: null, isOnlyLeft: first === null && isLeftBehind }
  }
  const reaches = blocks.map(() => new Map<number, ColumnReach>())
  /** Each walk runs past every block its column passes, so each is walked once. */
  const reach = (i: number, depth: number, by: 1 | -1): ColumnReach => {
    const column = by * (depth + 1)
    const found = reaches[i]?.get(column) ?? walk(i, depth, by)
    reaches[i]?.set(column, found)

    return found
  }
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

  const base: Omit<StrokeFades, 'arm'>[] = blocks.map((_, i) => {
    const own = fades[i] ?? none
    if (moves[i]?.isMoving) {
      const off = moves[i]?.isGone ? hidden : own
      const endOf = (r: ColumnReach): number | null | undefined =>
        r.isOnlyLeft ? i : r.stays ? null : (r.end ?? r.first ?? undefined)
      const sideOf =
        (by: 1 | -1) =>
        (depth: number): Fade => {
          const hasIn = ins[i]?.has(depth) === true
          const hasOn = ons[i]?.has(depth) === true
          const isThrough = hasIn && hasOn
          if (moves[i]?.isGone && !isThrough) return off
          const up = hasIn ? reach(i, depth, -1) : null
          const down = hasOn ? reach(i, depth, 1) : null
          if ((by === -1 ? up : down)?.isOnlyLeft) return hidden
          const above = up ? endOf(up) : i
          const below = down ? endOf(down) : i
          const fade = above === undefined || below === undefined ? off : shownLast([above, below])

          const isLost = isLostAt(i, depth, -1) || isLostAt(i, depth, 1)

          return isLost || up?.isCut || down?.isCut ? fadesOut(fade) : fade
        }

      return { own, above: sideOf(-1), below: sideOf(1), none, lacked: hidden }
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
    const kept = (by: 1 | -1) => (depth: number) =>
      reach(i, depth, by).isOnlyLeft ? hidden : isCut(depth, by) ? fadesOut(side(by)(depth)) : side(by)(depth)

    return { own, above: kept(-1), below: kept(1), none, lacked: hidden }
  })

  const columnFades = base.map((fadesHere, i) => {
    if (!moves[i]?.isMoving || moves[i]?.isGone) return fadesHere
    const side =
      (part: 'above' | 'below') =>
      (depth: number): Fade => {
        const isLost = isLostAt(i, depth, -1) || isLostAt(i, depth, 1)
        if (!isLost) return fadesHere[part](depth)
        const up = ins[i]?.has(depth) ? reach(i, depth, -1) : null
        const down = ons[i]?.has(depth) ? reach(i, depth, 1) : null

        return joinedFade(up, down, depth) ?? fadesHere[part](depth)
      }

    return { ...fadesHere, above: side('above'), below: side('below') }
  })

  return columnFades.map((f, i) => {
    const isWaitingForSpace = moves[i]?.isShut === true && !moves[i]?.isLeaving
    if (moves[i]?.isGone) return { ...f, arm: () => hidden }

    return { ...f, arm: depth => (isWaitingForSpace || f.above(depth) === none ? f.own : f.above(depth)) }
  })
}

/**
 * `f` with the fades of every stroke block `b` draws worked out here, once. A walk along a column grows with the list,
 * and Herdr stops a row's own draw past 50 ms, so a row's draw walks none.
 */
export function workedOut(f: StrokeFades, b: Block, passes: Column[], feeds: Column[]): StrokeFades {
  const tree = 'tree' in b ? (b.tree ?? []) : []
  const depths = new Set([...runsIn(b), ...runsOn(b), ...tree, ...passes, ...feeds].map(c => c.depth).concat(0))
  const at = (part: 'above' | 'below' | 'arm') => {
    const found = new Map([...depths].map(depth => [depth, f[part](depth)]))
    return (depth: number): Fade => {
      const fade = found.get(depth)
      if (fade === undefined) throw new Error(`no fade worked out at depth ${depth}`)
      return fade
    }
  }

  return { ...f, above: at('above'), below: at('below'), arm: at('arm') }
}

/**
 * The columns a parent that stays runs down to rows that leave, once its own form has lost them, as a fold shuts: those
 * the next block, while it leaves, runs in under the parent's mark. A card's header has no mark, so the column
 * starts under the header.
 */
export function feedsOf(blocks: Block[], moves: StrokeMove[]): Column[][] {
  return blocks.map((b, i) => {
    if (b.kind === 'card' || moves[i]?.isMoving || moves[i]?.isGone) return []
    let next = i + 1
    while (moves[next]?.isGone === true) next++
    const below = blocks[next]
    if (!below || !moves[next]?.isMoving) return []
    const depth = depthOf(b)
    const own = new Set(runsOn(b).map(c => c.depth))

    return runsIn(below).filter(c => c.depth === depth && !own.has(c.depth))
  })
}
