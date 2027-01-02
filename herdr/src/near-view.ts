import { LINE_PT, ROW_PAD_PT } from '../../core/view/layout'
import { isMoving as isMovingState } from '../../core/view/row-motion'
import { HOLD_MS, NEXT_FRAME_MS } from './block-glide'
import { formOf } from './block-text'
import { isOpenRow, type Block } from './blocks'
import type { ListPlace } from './list-places'
import { trackedTimes } from './tracked-times'
import type { Tracked, Tracks } from './tracks'

/**
 * A block of the list, the space above it, and its measured height, undefined until it measured. Until it is settled
 * (`Heights.isSettled`), it may rest at another height. With `isPanelLeftOut`, its height is less a panel its size still
 * counts, and the next draw's height may count that panel.
 */
export type ListItem = {
  block: Block
  above: number
  height: number | undefined
  isSettled: boolean
  isPanelLeftOut: boolean
}

/**
 * What the list draws in order: the block at `index`; its boxes with only its connectors, whose content is `height` tall if it never
 * measured; or a space as tall as the blocks left out there, with their ids.
 */
export type ListPart =
  | { is: 'block'; index: number }
  | { is: 'box'; index: number; height: number }
  | { is: 'space'; ids: string[]; height: number }

/** Every one of `items`, for a list that leaves none out. */
export const wholeParts = (items: readonly ListItem[]): ListPart[] => items.map((_, index) => ({ is: 'block', index }))

/** The part of a list on screen. Lengths are the ones the look sets, at zoom 1. */
type ListView = {
  place: ListPlace
  /** How far down the list is scrolled. */
  y: number
  height: number
  /** The space above the first block, and under the last one. */
  start: number
  end: number
  /** The block this draw scrolls into view, or null. */
  aim: string | null
  /** How far down the list is scrolled once the row that opened has come to its place, or null for where it is now. */
  restsAt: number | null
  /** Names the width and zoom the blocks wrap at. A height measured at another one is an estimate. */
  wrapsAt: string
}

/** A block's height, with what it was measured from. An estimate has no form, or no width, that a block can match. */
type Kept = { form: string; wrapsAt: string; height: number }

/** The blocks a draw drew whole, each with its form, and the ones of them that moved without sliding. */
type DrawnBlocks = {
  place: ListPlace
  wrapsAt: string
  forms: ReadonlyMap<string, string>
  movingWhole: ReadonlySet<string>
}

/** The height an unmeasured block counts as: one line, so a first draw leaves no room unfilled. */
const UNMEASURED = LINE_PT + 2 * ROW_PAD_PT

/** How many unmeasured blocks away from the view one draw adds to measure, with the ones that have not settled yet. */
const MEASURED_PER_DRAW = 12

/**
 * Chooses the blocks All and a coordinator's page draw: those within one screen of the view, and a space of the same height for the
 * rest. An open row is always drawn, so it keeps its field.
 *
 * A moving block may be anywhere between no height and its full height, so the blocks under it are near the view when any
 * place they pass through is. A block that enters or leaves shows its content only while its box is nearly open
 * (`enterDelayMs`), so the ones that started with it count as open. One that shows nothing near the view draws its
 * boxes and connectors alone, so the blocks under it still glide. Any other block that moves is drawn whole.
 *
 * It keeps each block's height by place, so a page the person goes back to opens where it was. A height is an estimate
 * until the block has settled, and the block is drawn until then. After that it holds while the block reads the same at
 * the same width. A block that moved without sliding is drawn once more when it stops, so it is measured as it stops.
 * A block above the view that is new or reads differently is drawn, so the rows on screen do not shift later. The rest
 * are measured a few at a time in the next draws, so the scroll bar is true. At a new width that takes in the blocks
 * above the view, since drawing them all at once holds up the app.
 */
export class NearView {
  private readonly kept = new Map<ListPlace, ReadonlyMap<string, Kept>>()
  private last: DrawnBlocks | null = null
  /** Where the nearest blocks left out above and below the view end and start. */
  private drawn = { from: -Infinity, to: Infinity }
  /** Where the last draw took the list to be. */
  private view = { y: 0, height: 0 }
  /** When the look draws again to draw more blocks, or null. */
  nextAt: number | null = null

  /** The blocks the last draw drew whole, or null when it drew no list this cuts. */
  get lastDrawn(): { has: (id: string) => boolean } | null {
    return this.last?.forms ?? null
  }

  /** Whether the last draw took the list to be scrolled to `y`. */
  isScrolledTo(y: number): boolean {
    return this.view.y === y
  }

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
   */
  partsOf(items: readonly ListItem[], view: ListView, tracks: Tracks, now: number, isFirst: boolean): ListPart[] {
    const { place, wrapsAt } = view
    const lastDraw = this.last?.place === place && this.last.wrapsAt === wrapsAt ? this.last : null
    const last = lastDraw?.forms ?? null
    const was = this.kept.get(place)
    const isOnlyView = isFirst || last === null
    const forms = new Map<string, string>()
    const movingWhole = new Set<string>()
    const kept = new Map<string, Kept>()
    let y = view.start
    let closedY = view.start
    const startedWith = new Map<string, number>()
    let isSettling = false
    const placed = items.map(({ block, above, height, isSettled: isSizeSettled, isPanelLeftOut }) => {
      const form = formOf(block)
      const old = was?.get(block.id)
      const isKept = old !== undefined && old.form === form && old.wrapsAt === wrapsAt
      const isRewrapped = old !== undefined && old.form === form && old.wrapsAt !== wrapsAt
      const isFromLastDraw = height !== undefined && last?.get(block.id) === form
      const tracked = tracks.rows.get(block.id)
      const isMoving = !isStill(tracked, now)
      const slide = isMoving && tracked ? slideOf(block.id, tracked) : null
      const isMovingWhole = isMoving && slide === null
      if (isMovingWhole || isPanelLeftOut) movingWhole.add(block.id)
      const isSettled = isSizeSettled && !isPanelLeftOut
      const hasJustStopped = !isMovingWhole && lastDraw?.movingWhole.has(block.id) === true
      const isMeasured = isFromLastDraw && isSettled && !hasJustStopped
      isSettling ||= isFromLastDraw && (!isSizeSettled || hasJustStopped)
      const isRestingForm = isMeasured && (!isMoving || slide !== null)
      const estimate = isRewrapped ? { form, wrapsAt: '' } : { form: '', wrapsAt }
      const known = isFromLastDraw ? { ...(isRestingForm ? { form, wrapsAt } : estimate), height } : old
      if (known) kept.set(block.id, known)
      // A block that changed while its page was away may now be short, and only a wider draw has blocks to spare.
      const isGuessed = isOnlyView && !isFromLastDraw && !isKept && !isRewrapped
      const top = y
      const content = known?.height ?? UNMEASURED
      const openAbove = slide === null ? 0 : (startedWith.get(slide) ?? 0)
      const showsFrom = closedY + openAbove
      y += above + content
      if (!isMoving) closedY += above + (isGuessed ? Math.min(content, UNMEASURED) : content)
      if (slide !== null) startedWith.set(slide, openAbove + above + content)
      return {
        block,
        form,
        content,
        top,
        showsFrom,
        bottom: y,
        isMoving,
        isSliding: slide !== null,
        isMeasured: isMeasured || (isKept && !hasJustStopped),
        isRewrapped,
      }
    })
    this.kept.set(place, kept)

    const aimed = placed.find(({ block }) => block.id === view.aim)
    const aimedY = aimed
      ? Math.min(aimed.top - view.start, Math.max(view.y, aimed.bottom + view.end - view.height))
      : view.y
    const shownY = view.restsAt ?? aimedY
    this.view = { y: shownY, height: view.height }
    const topmostIn = (listEnd: number) => Math.min(shownY, Math.max(0, listEnd + view.end - view.height))
    const from = topmostIn(y)
    const closedFrom = topmostIn(closedY)
    const to = shownY + view.height
    const reach = isOnlyView ? 0 : view.height
    let toMeasure = isOnlyView ? 0 : MEASURED_PER_DRAW
    let isLeftUnmeasured = false
    const isDrawn = placed.map(({ block, top, showsFrom, bottom, isMoving, isSliding, isMeasured, isRewrapped }) => {
      const isNear = bottom > closedFrom - reach && showsFrom < to + reach
      const isOpen = block.kind === 'row' && isOpenRow(block)
      if (isNear || isOpen || (isMoving && !isSliding)) return true
      if (isMeasured) return false
      if (top < from && !isRewrapped) return true
      if (isMoving) return false
      if (toMeasure > 0) return toMeasure-- > 0
      isLeftUnmeasured = true
      return false
    })

    const parts: ListPart[] = []
    this.drawn = { from: -Infinity, to: Infinity }
    placed.forEach(({ block, form, content, top, showsFrom, bottom, isMoving }, index) => {
      if (isDrawn[index]) {
        forms.set(block.id, form)
        parts.push({ is: 'block', index })
        return
      }
      if (bottom <= from) this.drawn.from = bottom
      else this.drawn.to = Math.min(this.drawn.to, showsFrom)
      if (isMoving) {
        parts.push({ is: 'box', index, height: content })
        return
      }
      const space = parts.at(-1)
      if (space?.is === 'space') {
        space.height += bottom - top
        space.ids.push(block.id)
      } else parts.push({ is: 'space', ids: [block.id], height: bottom - top })
    })
    this.last = { place, wrapsAt, forms, movingWhole }
    const isMoreDue = isLeftUnmeasured || isSettling || (isOnlyView && forms.size < items.length)
    this.nextAt = isMoreDue ? now + NEXT_FRAME_MS : null

    return parts
  }
}

/** Whether the draw before the one `near` picks next left out a block. */
export const leftOutOf = ({ lastDrawn }: NearView): ((id: string) => boolean) => {
  return id => lastDrawn !== null && !lastDrawn.has(id)
}

/** Whether nothing of a block moves or is about to. */
const isStill = (tracked: Tracked | undefined, now: number): boolean =>
  tracked !== undefined && trackedTimes(tracked).every(at => at <= now)

/**
 * Names the move of a block that enters or leaves and hides its content while its box is short of open, the same for
 * the ones that started with it from the same height. One that turned back mid-move started from a height of its own.
 * Null for a block that shows its content or changes its form as it moves.
 */
function slideOf(id: string, { track, glide, blockSwap }: Tracked): string | null {
  if (glide === null || blockSwap !== null) return null
  const { state, since } = track
  const isLeaving = state === 'leaving'
  const isOpening = state === 'entering' || !isMovingState(state)
  if (!isLeaving && !(isOpening && glide.waitsForSpace)) return null
  const isTurnedBack = isLeaving
    ? glide.shutAt === null || glide.shutAt < since + HOLD_MS
    : glide.opensAt === null || glide.shutForMs !== null

  return isTurnedBack ? id : isLeaving ? `leaving ${since}` : `entering ${glide.opensAt}`
}

/** The index of the last block drawn under the one at `at`: a PR's last row, or the block itself. */
export function lastUnder(blocks: readonly Block[], at: number): number {
  if (blocks[at]?.kind !== 'pr') return at
  const next = blocks.findIndex((b, i) => i > at && b.kind !== 'heading' && b.kind !== 'row')

  return (next < 0 ? blocks.length : next) - 1
}
