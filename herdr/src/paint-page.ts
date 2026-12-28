import type { Context, Element, Entity } from 'gpui-kit'
import type { DrawMemory } from './draw-memory'
import type { PaneContext } from './paint-context'
import type { LeavingPage } from './paint-slide'
import type { PaneSight } from './pane-sight'

/**
 * A row of a page: the key its view is kept by, what draws it, the block whose content it shows, if any, and when the
 * time of a button on it ends.
 */
export type PageRow = { key: string; draw: () => Element; blockId?: string; endsAt?: number }

/** A page a step worked out, for draws to show. */
export type Page = {
  rows: PageRow[]
  /** What presses, keys, size reports and the next step read of the page on screen. */
  memory: DrawMemory
  /** Whether it leaves out rows that a longer step would draw. */
  isShort: boolean
  /**
   * The same page with the rows in view by now, at the sizes they reported, which takes a fraction of the work. Null
   * while anything moves, and when a size came that the whole page takes in. While `heldUntil` gives a time, null when
   * its rows would be the same.
   */
  pickedAgain(): PageWork | null
  /**
   * When the slide that brings the page in ends, or null when none runs. Until then a page worked out anew would hold up
   * the slide's frames, so one the person did not ask for waits.
   */
  heldUntil(): number | null
  /** The pane around its rows. */
  screen(rows: Entity[]): Element
  /** The page as it slides out. */
  leaving: LeavingPage
  /** Ends its slide, so none plays as a hidden pane comes back. */
  rest(): void
  /** Runs as the first draw of the page ends, and again when Herdr cut off that draw. Presses act on the page from then. */
  shown(cx: Context): void
  /** Runs at each draw of the page after that. */
  drawnAgain(cx: Context): void
  /** Runs once Herdr has drawn all its rows too. Gives when to work out the next page, or null. */
  drew(cx: PaneContext): number | null
  /** When to pick rows again so more of the list is measured, or null. */
  picksAgainAt(): number | null
}

/** A page in the making. Each `yield` is a place where Herdr may take a key or a click before the rest. */
export type PageWork<T = Page> = Generator<void, T>

/** What the pane works out its pages with. */
export type PaneWork = {
  /** Runs one part of what the next page needs, in a call of its own. Gives whether there was one. */
  prepare(cx: PaneContext): boolean
  /** With `isShort`, the page has no moves and only the rows in view, and shows the sessions the last try began with. */
  workOut(cx: PaneContext, isShort: boolean): PageWork
  /** What Herdr tells the pane only by drawing it. */
  facts(): string
  /** Whether the pane knows the tab it is in. A page worked out before could show another session's inbox. */
  isPlaced(): boolean
  /** The terminal the person is in, as Herdr tells it. */
  focused(): string | null
  /** Whether `herdr-app check` draws the pane. It ends before a timer fires, and fails a mod that set one. */
  isChecking(): boolean
  sight: PaneSight
  /** Runs before a page is worked out for a hidden pane. */
  hide(): void
  /** Runs as the pane comes back into sight, before its next page is worked out. */
  cameBack(cx: PaneContext): void
}
