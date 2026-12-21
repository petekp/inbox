import type { Block } from './blocks'
import type { Paint } from './paint-theme'
import { HeldFades } from './held-fades'
import { BoxAims } from './box-aims'
import { FRAME_MS, HEIGHT_SETTLE_MS, springFrames } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'

/**
 * Where a page's lines sit: how far each depth of nesting steps in, the width the page's text has, how far in a met
 * goal's milestones sit, whether each block starts there (`isAtText`), and whether open done folds' rows sit level
 * with their fold.
 */
type Geometry = {
  step: number
  room: number
  inset: number
  atText: ReadonlyMap<string, boolean>
  isDoneFoldLevel: boolean
}

/** A block in this draw: its height as measured, the box its content springs in, and whether that box is shut. */
type Drawn = { block: Block; fit: number | undefined; box: string; isShut: boolean }

/**
 * No block measures under this key, so `isAtOnce` takes it at once only in a draw where the whole page takes heights
 * at once, as when a tab or page first draws.
 */
const PAGE_KEY = 'reflow page'

/** A height a box is within when it counts as open, as gpui-kit's spring stops there. */
const OPEN_SLACK_PX = 0.5

/** A change of step smaller than this moves no line by a pixel. */
const STEP_EPSILON = 0.01

const geometryOf = (blocks: Block[], p: Paint): Geometry => ({
  step: p.step,
  room: p.rowTextRoom,
  inset: p.statusInset,
  atText: new Map(blocks.map(b => [b.id, b.isAtText === true])),
  isDoneFoldLevel: p.isDoneFoldLevel,
})

/** Whether any block of `g` starts at a met goal's text, so its inset places a line. */
const hasAtText = (g: Geometry): boolean => [...g.atText.values()].some(at => at)

/** Whether drawing at `to` moves a line drawn at `from`. A block `from` did not draw moves nothing. */
const movesLines = (from: Geometry, to: Geometry): boolean =>
  Math.abs(from.step - to.step) >= STEP_EPSILON ||
  Math.abs(from.inset - to.inset) >= STEP_EPSILON ||
  from.isDoneFoldLevel !== to.isDoneFoldLevel ||
  [...to.atText].some(([id, at]) => (from.atText.get(id) ?? at) !== at)

/**
 * Whether a block's height can change with the step. A PR's text never nests, and a row steps in by the step only on a
 * tree's arm (`rowStep` in `paint-row.ts`).
 */
const isReflowed = (b: Block): boolean => b.kind !== 'pr' && (b.kind !== 'row' || (b.tree !== undefined && b.depth > 0))

/** `b` drawn at a met goal's text when `isAtText`, else at its own place. */
function heldAt(b: Block, isAtText: boolean): Block {
  if ((b.isAtText === true) === isAtText) return b
  if (isAtText) return { ...b, isAtText: true }
  const own = { ...b }
  delete own.isAtText

  return own
}

/** How long a box springing from `from` to `to` takes to come within `OPEN_SLACK_PX` of `to`. */
const openMs = (from: SpringState, to: number): number =>
  Math.max(
    0,
    springFrames(from, to).findIndex(x => Math.abs(to - x) <= OPEN_SLACK_PX),
  ) * FRAME_MS

const noop = () => {}

/**
 * Holds a page's lines where they are when the step or a met goal's inset moves them, until each box they need opened
 * has. A line that moves in wraps narrower at once, and a line that moves out keeps its narrower wrap while it slides
 * (`InsetWraps`), so a block can grow taller the moment its lines move. While the lines hold, a hidden copy of each
 * block draws at the new place with the wraps it will take while it slides, and its content box opens to the taller of
 * the two heights. Once every box that grew is open, the lines move and rewrap inside it, and the box keeps the copy's
 * height until the slide settles. A draw that takes heights at once, or a change of the pane's width, moves the lines
 * at once.
 */
export class ReflowHold {
  private shown: Geometry | null = null
  private waiting: { to: Geometry; round: number; since: number; movesAt: number | null } | null = null
  private round = 0
  private floor: { heights: ReadonlyMap<string, number>; until: number } | null = null
  private copyPaint: Paint | null = null
  /** When the lines next move, or a box lets go of the height it kept, or null. */
  nextAt: number | null = null

  /** The blocks and paint this draw shows: at the place the lines are held at, or at the new one. */
  begin(blocks: Block[], p: Paint): { blocks: Block[]; p: Paint } {
    const to = geometryOf(blocks, p)
    if (this.floor !== null && p.now >= this.floor.until) this.floor = null
    const shown = this.shown
    const w = this.waiting
    const isMovedAtOnce = shown === null || p.isAtOnce(PAGE_KEY) || shown.room !== to.room
    const isDue = w !== null && !movesLines(w.to, to) && w.movesAt !== null && p.now >= w.movesAt
    if (isMovedAtOnce) this.floor = null
    else if (isDue) this.floor = { heights: this.copyHeights(blocks, w.round, p), until: p.now + HEIGHT_SETTLE_MS }
    if (isMovedAtOnce || isDue || !movesLines(shown, to)) {
      this.shown = to
      this.waiting = null
      this.copyPaint = null

      return { blocks, p }
    }
    if (w === null || movesLines(w.to, to)) this.waiting = { to, round: ++this.round, since: p.now, movesAt: null }
    this.copyPaint = {
      ...p,
      ...{ press: noop, select: noop, collapse: noop, pick: noop, sizeReport: () => noop },
      insets: p.insets.peeking(),
      fades: new HeldFades(),
      boxes: new BoxAims(),
      idScope: `reflow ${this.round}`,
    }

    return {
      blocks: blocks.map(b => heldAt(b, shown.atText.get(b.id) ?? b.isAtText === true)),
      p: {
        ...p,
        step: shown.step,
        statusInset: hasAtText(shown) ? shown.inset : to.inset,
        isDoneFoldLevel: shown.isDoneFoldLevel,
      },
    }
  }

  /**
   * Whether this draw's Status blocks should sit level with their done folds, from `isDoneFoldLevel` at the pane's
   * width: as the lines are shown while they hold, and as asked once they move, as `begin` moves them. A pane whose
   * text has `room` other than the shown lines' moves at once.
   */
  levelFor(isDoneFoldLevel: boolean, room: number, now: number): boolean {
    const shown = this.shown
    const w = this.waiting
    const isMoving = shown === null || shown.room !== room || (w !== null && w.movesAt !== null && now >= w.movesAt)

    return isMoving ? isDoneFoldLevel : shown.isDoneFoldLevel
  }

  /**
   * The key block `b`'s hidden copy measures under and the paint it draws with, at the new place and with presses and
   * measures that do nothing, or null while the lines are not held.
   */
  copyOf(b: Block): { key: string; paint: Paint } | null {
    const paint = this.copyPaint
    const w = this.waiting

    return paint === null || w === null || !isReflowed(b) ? null : { key: copyKeyOf(w.round, b.id), paint }
  }

  /** The least height block `id`'s content box opens to in this draw, or undefined for none. */
  floorOf(id: string, p: Paint): number | undefined {
    const w = this.waiting
    if (w !== null) return p.heights.get(copyKeyOf(w.round, id))

    return this.floor?.heights.get(id)
  }

  /**
   * Ends a draw: sets when the held lines move. They move once every copy has measured and each box that grew is open,
   * at once when none grew, and after `HEIGHT_SETTLE_MS` when a copy never measures.
   */
  settle(drawn: Drawn[], p: Paint): void {
    const w = this.waiting
    if (w !== null) {
      const copies = drawn.filter(d => isReflowed(d.block) && !d.isShut)
      const heights = copies.map(d => p.heights.get(copyKeyOf(w.round, d.block.id)))
      const opensAt = copies.flatMap((d, i) => {
        const to = heights[i]
        if (to === undefined || to <= (d.fit ?? 0) + OPEN_SLACK_PX) return []
        const from = p.boxes.fromOf(d.box) ?? { x: d.fit ?? 0, v: 0 }

        return [(p.boxes.at(d.box) ?? p.now) + openMs(from, to)]
      })
      const isMeasured = heights.every(h => h !== undefined)
      w.movesAt = isMeasured ? Math.max(p.now, ...opensAt) : w.since + HEIGHT_SETTLE_MS
    }
    const ends = [w?.movesAt ?? null, this.floor?.until ?? null].filter(at => at !== null)
    this.nextAt = ends.length === 0 ? null : Math.min(...ends)
  }

  private copyHeights(blocks: Block[], round: number, p: Paint): ReadonlyMap<string, number> {
    return new Map(
      blocks.flatMap(b => {
        const height = p.heights.get(copyKeyOf(round, b.id))
        return height === undefined ? [] : [[b.id, height] as const]
      }),
    )
  }
}

/** The key a block's hidden copy measures under, new for each move so no earlier copy's height is read. */
const copyKeyOf = (round: number, id: string): string => `reflow ${round} ${id}`
