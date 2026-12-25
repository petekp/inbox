import type { SessionView } from '../../core/view/session-view'
import type { ShownGroup } from './background'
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
import { ReflowHold } from './reflow-hold'
import type { PanePages } from './pane-pages'
import { SpentLeaves } from './spent-leaves'
import { UnseenSpace } from './unseen-space'
import { TabCounts } from './tab-counts'
import type { TimeLeft } from './time-left'
import { NO_TRACKS, type Tracks } from './tracks'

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
  /** The view of its session the draw showed, or null for a draw that showed no session's view. */
  view: SessionView | null
  /** The terminal the draw followed. */
  terminal: string | null
  /** The Group tab drawn, or null. */
  shownGroup: ShownGroup | null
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
  fetched: FetchedReads
  message: MessageLook
  fades: HeldFades
  boxes: BoxAims
  insets: InsetWraps
  reflow: ReflowHold
  near: NearView
  unseen: UnseenSpace
  spentLeaves: SpentLeaves
}

export const firstMemory = (pages: PanePages): DrawMemory => ({
  pages,
  typing: null,
  view: null,
  terminal: null,
  shownGroup: null,
  blocks: [],
  hints: {},
  lastDraw: NO_DRAW,
  tracks: NO_TRACKS,
  tracksOf: '',
  timeLeft: new Map(),
  linesAbove: NO_LINES_ABOVE,
  tabCounts: new TabCounts(),
  heights: new Heights(),
  fetched: new FetchedReads(),
  message: new MessageLook(),
  fades: new HeldFades(),
  boxes: new BoxAims(),
  insets: new InsetWraps(),
  reflow: new ReflowHold(),
  near: new NearView(),
  unseen: new UnseenSpace(),
  spentLeaves: new SpentLeaves(),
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
  reflow: copied(last.reflow),
  near: copied(last.near),
  unseen: copied(last.unseen),
  spentLeaves: copied(last.spentLeaves),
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
