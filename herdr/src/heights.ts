/** A box's size in px. */
type Size = { width: number; height: number }

/** A size with the list block its box is part of, if any. */
type Measured = Size & { blockId: string | undefined }

/** What follows a block's id in the id of the copy it leaves behind when it moves to another place, and the time it moved. */
const MOVED_FROM = '~from '

/** What follows a block's id in the id of its boxes at the new place it moved to, and the time it moved. */
export const MOVED_TO = '~to '

/** The id of the copy a block leaves in its old place, when it moves at `at` ms. */
export const copyIdOf = (id: string, at: number): string => `${id}${MOVED_FROM}${at}`

const COPY_END = new RegExp(`${MOVED_FROM}\\d+$`)

/** The key of the block a copy was made from, or the key itself. */
const originalKey = (key: string): string => (key.includes(MOVED_FROM) ? key.replace(COPY_END, '') : key)

/** Whether `id` is the id of the copy a block left in its old place. */
export const isCopyId = (id: string): boolean => originalKey(id) !== id

/** The app's zoom from its `settings()`, 1 when unset. */
export function zoomOf(settings: Record<string, unknown>): number {
  const zoom = settings.zoom

  return typeof zoom === 'number' && zoom > 0 ? zoom : 1
}

/** The sizes the look last measured, by key: each box's height and width. */
export type Sizes = {
  get: (key: string) => number | undefined
  widthOf: (key: string) => number | undefined
  /** What `work` gives, which `name` and the sizes it reads decide. The look works it out once while no size changes. */
  once: <T>(name: string, work: () => T) => T
}

/** No measured sizes, as before a look's first measure. */
export const NO_SIZES: Sizes = { get: () => undefined, widthOf: () => undefined, once: (_, work) => work() }

/**
 * The size each list block and each row's panel last measured, by key, at zoom 1, the scale every size the look sets
 * is in. A block's box draws at its measured height so a change to its content glides from the old height to the new
 * one. A size stays while an element that reports it is drawn, since gpui-kit reports a size again only when it
 * changes. A size the last finished draw neither read nor drew an element for goes, since gpui-kit reports an
 * element's size afresh when it is drawn again. The sizes of a block the draw left out stay, so the block draws at once
 * as it was when it comes back.
 */
export class Heights {
  private sizes = new Map<string, Measured>()
  private resized = new Set<string>()
  private isChanged = false
  private formingSince: number | null = null
  /** Whether the draw before the last `isForming` call took its heights at once, as a forming page does. */
  wasForming = false
  private zoom: number | null = null
  private drawnKeys = new Set<string>()
  private leftOut: ReadonlySet<string> = new Set()
  private changed = new Set<string>()
  private unsettled: ReadonlySet<string> = new Set()
  /** The list blocks with a size as this page was begun. */
  private sizedBefore: ReadonlySet<string> = new Set()
  /** Whether a size came that only a page worked out anew takes in, as one a block on screen glides to. */
  isPageDue = false
  private worked = new Map<string, unknown>()

  /** Notes that this draw draws an element that reports its size under `key`, or reads the size, so the size stays. */
  drawn(key: string) {
    if (this.drawnKeys.has(key)) return
    this.drawnKeys.add(key)
    this.drawnKeys.add(originalKey(key))
  }

  /** Notes the ids of the blocks this draw leaves out of the list. */
  leaveOut(ids: readonly string[]) {
    this.leftOut = new Set(ids)
  }

  /**
   * Forgets the sizes the last finished draw neither read nor drew an element for, but for those of the blocks it left
   * out, and starts noting this draw's. A size the draw reads stays, as the width of a copy drawn only until it measured.
   */
  startDraw() {
    this.settle()
    this.isPageDue = false
    for (const [key, { blockId }] of this.sizes) {
      const isLeftOut = blockId !== undefined && this.leftOut.has(blockId)
      if (!isLeftOut && !this.drawnKeys.has(key)) this.sizes.delete(key)
    }
    this.sizedBefore = new Set([...this.sizes.values()].flatMap(({ blockId }) => blockId ?? []))
    this.drawnKeys = new Set()
    this.leftOut = new Set()
    this.worked = new Map()
  }

  /** The blocks with a new size since the last `settle`. */
  get newlySized(): ReadonlySet<string> {
    return this.changed
  }

  /** Notes that the rows picked next were picked with every size reported so far. */
  settle() {
    this.unsettled = this.changed
    this.changed = new Set()
  }

  /**
   * Whether the last finished draw brought no new size of block `id`. A new size can change how the block draws, as a
   * title is cut once its words are measured, so a height measured beside one may not be the height it rests at.
   */
  isSettled(id: string): boolean {
    return !this.unsettled.has(id)
  }

  /** A block's copy in its old place has no size of its own until it measures, and takes its original's until then. */
  get(key: string): number | undefined {
    this.drawn(key)
    return (this.sizes.get(key) ?? this.sizes.get(originalKey(key)))?.height
  }

  once<T>(name: string, work: () => T): T {
    if (!this.worked.has(name)) this.worked.set(name, work())
    return this.worked.get(name) as T
  }

  /** The width a box last measured, at zoom 1, or its original's for a copy that has not measured yet, as `get`. */
  widthOf(key: string): number | undefined {
    this.drawn(key)
    return (this.sizes.get(key) ?? this.sizes.get(originalKey(key)))?.width
  }

  /** Whether both last measured at one zoom, so text wraps alike in both in a pane of one width. */
  isAtZoomOf(other: Heights): boolean {
    return this.zoom === other.zoom
  }

  /**
   * Saves a size gpui-kit's size callback reported at `zoom`. The callback reports a size the zoom has already scaled,
   * while a size set on an element, as `h`, is at zoom 1 and the app scales it, so the size is kept divided by the zoom.
   * True when its height changed, so the look draws again to move to it, or when the zoom changed, so the look draws
   * again with the sizes it reads from the zoom, as whether the pane is narrow. A box whose height changed with its
   * width, as when the pane is resized, takes its new height in the next draw instead of gliding to it, so its text
   * does not lag the pane. With `isWidthDrawn`, a change of width alone is also true, for a box whose width the look
   * reads to choose a form, as answer buttons' widths choose whether they sit side by side. `blockId` is the list block
   * the box is part of.
   */
  measure(key: string, reported: Size, zoom: number, isWidthDrawn = false, blockId?: string): boolean {
    const size = { width: reported.width / zoom, height: reported.height / zoom }
    const isZoomChanged = this.zoom !== null && this.zoom !== zoom
    this.zoom = zoom
    const was = this.sizes.get(key)
    this.sizes.set(key, { ...size, blockId })
    this.worked = new Map()
    const isRewrapped = was !== undefined && was.width !== size.width && was.height !== size.height
    if (isRewrapped) this.resized.add(key)
    if (was?.height !== size.height) this.isChanged = true

    const isDrawDue = was?.height !== size.height || isZoomChanged || (isWidthDrawn && was?.width !== size.width)
    if (isDrawDue && blockId !== undefined) this.changed.add(blockId)
    const isOfNewBlock = blockId !== undefined && !this.sizedBefore.has(blockId)
    if (isDrawDue && (!isOfNewBlock || isRewrapped || isZoomChanged)) this.isPageDue = true

    return isDrawDue
  }

  /** The keys whose height changed with their width since the last draw. Each draws once at its own height. */
  takeResized(): ReadonlySet<string> {
    const resized = this.resized
    this.resized = new Set()

    return resized
  }

  /**
   * Whether the page drawn at `now` still forms. A newly shown page (`isFirst`) draws at once, and keeps taking its
   * heights at once while each draw brings new measures, as when its answers' measured widths stack them, so a row drawn
   * for the first time comes to rest at its measured height instead of springing to it under its buttons. A draw that
   * follows the person's input (`isInput`) ends it, so what their input changes moves as on a formed page, from boxes
   * whose heights are declared.
   */
  isForming(isFirst: boolean, now: number, isInput = false): boolean {
    const isChanged = this.isChanged
    this.isChanged = false
    const since = this.formingSince
    this.wasForming = since !== null
    const isStillForming = since !== null && isChanged && !isInput && now - since < PAGE_FORMS_MS
    this.formingSince = isFirst ? now : isStillForming ? since : null

    return this.formingSince !== null
  }
}

/** How long a newly shown page keeps taking its heights at once while its measures still change. */
const PAGE_FORMS_MS = 100

/** The key a row's title is measured under. */
export const titleId = (id: string): string => `title ${id}`

/** The key a row's lines under its title, with its panel, are measured under. */
export const restId = (id: string): string => `rest ${id}`

/** The key a PR block's title is measured under. */
export const prHeadId = (id: string): string => `head ${id}`

export const addedStatusId = (id: string, n: number): string => `status above ${id} ${n}`
export const statusLineId = (id: string, n: number): string => `status above ${id} line ${n}`

/** The keys a held line that lets go is measured under: its box as it shuts, and the line in it. */
export const aboveId = (id: string): string => `above ${id}`
export const aboveLineId = (id: string): string => `above line ${id}`

/** The keys the lines an open row adds are measured under: their box as it opens, the lines in it, and those that join them. */
export const laterLinesId = (id: string): string => `later ${id}`
export const addedId = (id: string): string => `added ${id}`
export const addedLinesId = (id: string): string => `added lines ${id}`
export const droppedId = (id: string): string => `dropped ${id}`
export const droppedLinesId = (id: string): string => `dropped lines ${id}`

/** The keys the n-th line a closing row's closed form adds above its buttons is measured under: its box, and the line. */
export const addedAboveId = (id: string, n: number): string => `added above ${id} ${n}`
export const addedAboveLineId = (id: string, n: number): string => `added above line ${id} ${n}`

/** The key a row's panel is measured under, beside the row's own height. */
export const panelId = (id: string): string => `panel ${id}`

/** The key a row's widest age form measures its width under. It ends with the row's id, as a moved row's copy reads it. */
export const widestAgeKey = (id: string): string => `widest age ${id}`

/** The key a row's widest title word measures its width under, on one line. It ends with the row's id, as `widestAgeKey`. */
export const widestWordKey = (id: string): string => `widest word ${id}`
