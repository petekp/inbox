import { LINE_PT, ROW_PAD_PT } from '../../core/view/layout'
import { NEXT_FRAME_MS } from './block-glide'
import { isOpenRow, type Block } from './blocks'
import type { ListPlace } from './list-places'
import { trackedTimes } from './tracked-times'
import type { Tracks } from './tracks'

/** A block of the list, the space above it, and its measured height, undefined until it measured. */
export type ListItem = { block: Block; above: number; height: number | undefined }

/** What the list draws in order: the block at `index`, or a space as tall as the blocks left out there, with their ids. */
export type ListPart = { is: 'block'; index: number } | { is: 'space'; ids: string[]; height: number }

/** The part of a list on screen. Lengths are the ones the look sets, at zoom 1. */
type ListView = {
  place: ListPlace
  /** How far down the list is scrolled. */
  y: number
  height: number
  /** The space above the first block, and under the last one. */
  start: number
  end: number
  /** Names the width and zoom the blocks wrap at. A height measured at another one is an estimate. */
  wrapsAt: string
}

/** A block's height, with what it was measured from. */
type Kept = { form: string; wrapsAt: string; height: number }

/** The height an unmeasured block counts as: one line, so a first draw leaves no room unfilled. */
const UNMEASURED = LINE_PT + 2 * ROW_PAD_PT

/** How many unmeasured blocks away from the view one draw adds, to measure them. */
const MEASURED_PER_DRAW = 24

/**
 * Chooses the blocks All and Group draw: those within one screen of the view, and a space of the same height for the
 * rest. A block that moves and an open row are always drawn, so a move keeps its boxes and an open row its field.
 *
 * A moving block may be anywhere between no height and its full height, so the blocks under it are near the view when any
 * place they pass through is.
 *
 * It keeps each block's height by place, so a page the person goes back to opens where it was. A height holds while the
 * block reads the same at the same width. A block above the view that is new or reads differently is drawn, so the rows
 * on screen do not shift later. The rest are measured a few at a time in the next draws, so the scroll bar is true. At a
 * new width that takes in the blocks above the view, since drawing them all at once can pass Herdr's limit for a draw.
 */
export class NearView {
  private readonly kept = new Map<ListPlace, ReadonlyMap<string, Kept>>()
  private last: { place: ListPlace; wrapsAt: string; forms: ReadonlyMap<string, string> } | null = null
  /** Where the nearest blocks left out above and below the view end and start. */
  private drawn = { from: -Infinity, to: Infinity }
  /** Where the list was at the last draw, and whether it rests there on the blocks in view. */
  private view = { y: 0, height: 0, isRested: false }
  /** When the look draws again to draw more blocks, or null. */
  nextAt: number | null = null

  /** Whether the list moved to `y` since the last draw, near blocks that draw left out. */
  isShortAt(place: ListPlace, y: number, height: number): boolean {
    if (this.last?.place !== place || this.isAt(y, height)) return false
    return y - height / 2 < this.drawn.from || y + height * 1.5 > this.drawn.to
  }

  private isAt(y: number, height: number): boolean {
    return this.view.y === y && this.view.height === height
  }

  /** Notes that a draw shows a list this does not cut, or none. */
  forget(): void {
    this.last = null
    this.nextAt = null
  }

  /**
   * The parts one draw shows. The first draw of a page, or at a new width, shows only the blocks in view, so it is short.
   * After the last try the list stays that short until it scrolls or its size changes.
   */
  partsOf(
    items: readonly ListItem[],
    view: ListView,
    tracks: Tracks,
    now: number,
    { isFirst, isLastTry }: { isFirst: boolean; isLastTry: boolean },
  ): ListPart[] {
    const { place, wrapsAt } = view
    const last = this.last?.place === place && this.last.wrapsAt === wrapsAt ? this.last.forms : null
    const was = this.kept.get(place)
    const isRested = isLastTry || (last !== null && this.view.isRested && this.isAt(view.y, view.height))
    this.view = { y: view.y, height: view.height, isRested }
    const isOnlyView = isFirst || last === null || isRested
    const forms = new Map<string, string>()
    const kept = new Map<string, Kept>()
    let y = view.start
    let closedY = view.start
    const placed = items.map(({ block, above, height }) => {
      const form = formOf(block)
      const old = was?.get(block.id)
      const isKept = old !== undefined && old.form === form && old.wrapsAt === wrapsAt
      const isMeasured = height !== undefined && last?.get(block.id) === form
      const isMoving = !isStill(tracks, block.id, now)
      // A height measured mid-move may be of a form the block does not keep.
      const known = isMeasured ? { form: isMoving ? '' : form, wrapsAt, height } : old
      if (known) kept.set(block.id, known)
      const top = y
      const closedTop = closedY
      const tall = above + (known?.height ?? UNMEASURED)
      y += tall
      if (!isMoving) closedY += tall
      const isRewrapped = old !== undefined && old.form === form && old.wrapsAt !== wrapsAt
      return { block, form, top, closedTop, bottom: y, isMoving, isMeasured: isMeasured || isKept, isRewrapped }
    })
    this.kept.set(place, kept)

    const topmostIn = (listEnd: number) => Math.min(view.y, Math.max(0, listEnd + view.end - view.height))
    const from = topmostIn(y)
    const closedFrom = topmostIn(closedY)
    const to = view.y + view.height
    const reach = isOnlyView ? 0 : view.height
    let toMeasure = isOnlyView ? 0 : MEASURED_PER_DRAW
    let isLeftUnmeasured = false
    const isDrawn = placed.map(({ block, top, closedTop, bottom, isMoving, isMeasured, isRewrapped }) => {
      const isNear = bottom > closedFrom - reach && closedTop < to + reach
      const isOpen = block.kind === 'row' && isOpenRow(block)
      if (isNear || isOpen || isMoving) return true
      if (isMeasured) return false
      if (top < from && !isRewrapped) return true
      if (toMeasure > 0) return toMeasure-- > 0
      isLeftUnmeasured = true
      return false
    })

    const parts: ListPart[] = []
    this.drawn = { from: -Infinity, to: Infinity }
    placed.forEach(({ block, form, top, closedTop, bottom }, index) => {
      if (isDrawn[index]) {
        forms.set(block.id, form)
        parts.push({ is: 'block', index })
        return
      }
      if (bottom <= from) this.drawn.from = bottom
      else if (this.drawn.to === Infinity) this.drawn.to = closedTop
      const space = parts.at(-1)
      if (space?.is === 'space') {
        space.height += bottom - top
        space.ids.push(block.id)
      } else parts.push({ is: 'space', ids: [block.id], height: bottom - top })
    })
    this.last = { place, wrapsAt, forms }
    const isMoreDue = isLeftUnmeasured || (isOnlyView && forms.size < items.length)
    this.nextAt = isMoreDue && !isRested ? now + NEXT_FRAME_MS : null

    return parts
  }
}

/** What block `b` reads as, apart from its age, so a minute that passes does not measure every row again. */
const formOf = (b: Block): string => JSON.stringify(b, (key, value: unknown) => (key === 'age' ? undefined : value))

/** Whether nothing of block `id` moves or is about to. */
function isStill(tracks: Tracks, id: string, now: number): boolean {
  const tracked = tracks.rows.get(id)

  return tracked !== undefined && trackedTimes(tracked).every(at => at <= now)
}
