import { zoomOf } from './heights'

/** The shared value that keeps the width the person last dragged a panel to, at zoom 1. Herdr saves it across restarts. */
const WIDTH_KEY = 'inbox.paneWidth'
/** The shared value that lists the open panes given a width already. Herdr restores their widths itself. */
const PLACED_KEY = 'inbox.placed-panes'
/** Widths closer than this count as the same: a new panel stays as Herdr split it, and a change is no drag. */
const CLOSE_ENOUGH = 8
/** The least width, at zoom 1, a new panel leaves the terminal it was split from. */
const MIN_TERMINAL = 240
/** How long a width holds before it counts as settled, so a drag writes once. */
const SETTLE_MS = 400

/** The Herdr app's calls the panel's width needs, which `main.ts` passes in. */
export type PaneWidthApp = {
  panes(): readonly { pane: string; tab: string; zoomed: boolean }[]
  settings(): Record<string, unknown>
  layout?(): unknown
  shared?(key: string): unknown
  setShared?(key: string, value: unknown): unknown
  run(name: string, args: Record<string, unknown>): unknown
}

type Timers = { timer: { after(ms: number, fire: () => void): { cancel(): void } } }
type Tasks = { spawn(body: () => Promise<void>): unknown }

/** A width at zoom 1, and what else sets the panel's width: the window, the zoom, the layout and the tab's panes. */
type Settled = { width: number; arrangement: string }

/**
 * Gives a new panel the width the person last dragged one to. `/inbox` splits a panel at half the terminal's pane, so
 * the panel's first width is moved to the kept one with `pane.resize`, or as near as leaves the terminal room. A
 * settled width is kept only when it differs from the last one while the window, the zoom, the layout and the tab's
 * panes stayed the same, since only a drag of the divider does that. A panel that is zoomed or alone in its tab has no
 * divider, so its width is never kept.
 */
export class PaneWidth {
  /** The window's width at the last draw, which Herdr gives only while the panel draws. */
  windowWidth = 0
  private isPlaced = false
  /** The last width the size callback reported, before it settles. */
  private reported: number | null = null
  private settled: Settled | null = null
  /** The width the panel's own resize started from and whether it widens the panel, until a new width settles. */
  private asked: { from: number; isWider: boolean } | null = null
  private timer: { cancel(): void } | null = null

  constructor(
    private readonly app: PaneWidthApp,
    private readonly ownPane: () => string | undefined,
    private readonly isChecking: () => boolean,
  ) {}

  /** Takes a width the size callback reported, which the zoom has already scaled. */
  measured(width: number, cx: Timers): void {
    const isDrawn = Number.isFinite(width) && width > 0
    if (!isDrawn || this.isChecking()) return
    this.reported = width
    this.place(width)
    this.timer?.cancel()
    this.timer = cx.timer.after(SETTLE_MS, () => {
      this.place(width)
      this.settle(width)
    })
  }

  /**
   * Places the panel once its pane is known, as when the host labels it after its width settled. No size change
   * follows the label, and a draw cannot move the panel itself, so a task does.
   */
  tracked(cx: Tasks): void {
    const { reported } = this
    if (this.isPlaced || reported === null || this.ownPane() === undefined) return
    cx.spawn(async () => this.place(reported))
  }

  close(): void {
    this.timer?.cancel()
  }

  /** The panel's pane id and the ids of its tab's panes, or null while the panel has no pane or no divider. */
  private split(): { pane: string; tabPanes: string[] } | null {
    const panes = this.app.panes()
    const own = panes.find(p => p.pane === this.ownPane())
    if (own === undefined) return null
    const tabPanes = panes.filter(p => p.tab === own.tab).map(p => p.pane)
    const hasDivider = !own.zoomed && tabPanes.length > 1

    return hasDivider ? { pane: own.pane, tabPanes } : null
  }

  /** Lists the panel's pane as placed. Returns false for a pane listed already, as after the app or the mod restarts. */
  private listAsPlaced(own: string): boolean {
    const stored = this.app.shared?.(PLACED_KEY)
    const placed: unknown[] = Array.isArray(stored) ? stored : []
    if (placed.includes(own)) return false
    const open = this.app.panes().map(p => p.pane)
    this.app.setShared?.(PLACED_KEY, [...placed.filter(p => open.some(o => o === p)), own])

    return true
  }

  /** Moves a new panel to the kept width, once its pane is known. */
  private place(width: number): void {
    const own = this.ownPane()
    if (this.isPlaced || own === undefined) return
    this.isPlaced = true
    if (!this.listAsPlaced(own)) return
    const split = this.split()
    const kept = this.app.shared?.(WIDTH_KEY)
    if (split === null || typeof kept !== 'number' || !Number.isFinite(kept) || kept <= 0) return
    const from = width / zoomOf(this.app.settings())
    // Herdr splits a new panel at half, so the terminal beside it is as wide as the panel.
    const widest = Math.max(from, 2 * from - MIN_TERMINAL)
    const wider = Math.min(kept, widest) - from
    if (Math.abs(wider) < CLOSE_ENOUGH) return
    this.asked = { from: Math.round(from), isWider: wider > 0 }
    // `pane.resize` moves the border by zoom-1 pixels. A panel the inbox splits sits right of it, so left widens the panel.
    const direction = wider > 0 ? 'left' : 'right'
    this.app.run('pane.resize', { pane: split.pane, direction, px: Math.round(Math.abs(wider)) })
  }

  /**
   * Whether `width` is what the panel's own resize brought, which stops short of the kept width in a narrow window and
   * can arrive late. A panel Herdr could not move further can only be dragged the other way.
   */
  private isOwnResize(width: number): boolean {
    const asked = this.asked
    if (asked === null || width === asked.from) return false
    this.asked = null

    return asked.isWider ? width > asked.from : width < asked.from
  }

  private settle(width: number): void {
    const split = this.split()
    if (split === null) return
    const zoom = zoomOf(this.app.settings())
    const arrangement = JSON.stringify([this.windowWidth, zoom, split.tabPanes, this.app.layout?.()])
    const last = this.settled
    const now = { width: Math.round(width / zoom), arrangement }
    const isOwnResize = this.isOwnResize(now.width)
    const isSameArrangement = last?.arrangement === arrangement
    if (isSameArrangement && Math.abs(last.width - now.width) < CLOSE_ENOUGH) return
    this.settled = now
    if (isSameArrangement && !isOwnResize) this.app.setShared?.(WIDTH_KEY, now.width)
  }
}
