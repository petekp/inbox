import type { Block } from './blocks'
import { BoxAims } from './box-aims'
import { NO_DRAW, type LastDraw } from './controller'
import { FetchedReads } from './fetched'
import { HeldFades } from './held-fades'
import { NO_LINES_ABOVE, type LinesAbove } from './held-line'
import { Heights } from './heights'
import { InsetWraps } from './inset-wraps'
import { MessageLook } from './paint-message'
import { NearView } from './near-view'
import type { DrawnOn } from './page-rows'
import type { PanePages } from './pane-pages'
import type { LeavingPage } from './paint-slide'
import type { RowLock } from './row-lock'
import { FIRST_PAGE, type Slide } from './slide'
import { UnseenSpace } from './unseen-space'
import { TabCounts } from './tab-counts'
import type { TimeLeft } from './time-left'
import { NO_TRACKS, type Tracks } from './tracks'

/** The sizes a page had as the person left it, in a pane `width` wide. */
export type LeftSizes = { heights: Heights; listHeight: number | null; width: number }

/**
 * What the last finished draw leaves for the presses, keys and size reports that follow it, and for the next draw.
 * Herdr can stop a draw anywhere, and keeps the tree before it on screen. So a draw changes only its own copy, from
 * `nextMemory`, and the look takes that copy once the draw has finished.
 */
export type DrawMemory = {
  /** The pages, with the one drawn on top. */
  pages: PanePages
  /** The row whose field was open as the draw was worked out, or null. One opened since shows from the next draw. */
  typing: string | null
  /** What presses and keys act on. */
  on: DrawnOn
  /** The terminal the draw followed. */
  terminal: string | null
  /** When each row of the sessions a coordinator runs arrived, for those the draw showed. All waits for `AGE_TICK_MS`. */
  runTimes: readonly number[]
  /** The blocks drawn, whose buttons give a key's press its label and effects. */
  blocks: Block[]
  /** The placeholder of each field the draw offered, by row. */
  hints: Record<string, string>
  lastDraw: LastDraw
  tracks: Tracks
  tracksOf: string
  timeLeft: ReadonlyMap<string, TimeLeft>
  linesAbove: LinesAbove
  tabCounts: TabCounts
  heights: Heights
  /** The height Herdr gave the page's list, or null before its first report. */
  listHeight: number | null
  /** The sizes of the pages left lately, by place, so a page the person goes back to draws at its sizes at once. */
  left: ReadonlyMap<string, LeftSizes>
  fetched: FetchedReads
  message: MessageLook
  fades: HeldFades
  boxes: BoxAims
  insets: InsetWraps
  near: NearView
  unseen: UnseenSpace
  /** The open row's buttons that wait, and until when. */
  lock: RowLock | null
  /** The pages on the pane: the one on top and, during a slide, each one still leaving. */
  slide: Slide<LeavingPage>
}

export const firstMemory = (pages: PanePages): DrawMemory => ({
  pages,
  typing: null,
  on: { page: pages.page, view: null, all: null, runs: null },
  terminal: null,
  runTimes: [],
  blocks: [],
  hints: {},
  lastDraw: NO_DRAW,
  tracks: NO_TRACKS,
  tracksOf: '',
  timeLeft: new Map(),
  linesAbove: NO_LINES_ABOVE,
  tabCounts: new TabCounts(),
  heights: new Heights(),
  listHeight: null,
  left: new Map(),
  fetched: new FetchedReads(),
  message: new MessageLook(),
  fades: new HeldFades(),
  boxes: new BoxAims(),
  insets: new InsetWraps(),
  near: new NearView(),
  unseen: new UnseenSpace(),
  lock: null,
  slide: FIRST_PAGE,
})

/** The copy a draw changes. */
export const nextMemory = (last: DrawMemory): DrawMemory => ({
  ...last,
  tabCounts: copied(last.tabCounts),
  heights: copied(last.heights),
  fetched: copied(last.fetched),
  message: copied(last.message),
  fades: begun(last.fades),
  boxes: begun(last.boxes),
  insets: begun(last.insets),
  near: copied(last.near),
  unseen: copied(last.unseen),
})

/** A copy of `from` for the next draw. */
function begun<T extends { begin: () => void }>(from: T): T {
  const next = copied(from)
  next.begin()

  return next
}

/** `from` with fields, maps and sets of its own. The values in them are shared, so a draw replaces one to change it. */
export function copied<T extends object>(from: T): T {
  const own = Object.entries(from).map(([key, value]: [string, unknown]) => [
    key,
    value instanceof Map ? new Map(value) : value instanceof Set ? new Set(value) : value,
  ])

  return Object.assign(Object.create(Object.getPrototypeOf(from)), Object.fromEntries(own))
}
