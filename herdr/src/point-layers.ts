/** How long one point's picture takes to fade in over the last, or a picture over how it was. */
export const LAYER_FADE_MS = 180

type Moved = { key: string; since: number }

/** A picture as the next draw shows it. One at 0 is drawn unseen, so that Herdr has it ready. */
export type Layer = { key: string; opacity: 0 | 1 }

/**
 * Which pictures fill the window, one over the other. The next one fades in on top of the last, which stays whole under
 * it, so what is behind them never shows. Going back to one that is still there fades out those above it.
 */
export class PointLayers {
  /** The whole ones, bottom to top. The last is the one the window shows. */
  private stack: Moved[] = []
  /** Those fading out over them. */
  private going: Moved[] = []
  /** Those the last draw had. Herdr fades only an element it drew before. */
  private drawn: ReadonlySet<string> = new Set()

  show(key: string, now: number, isAtOnce: boolean): void {
    this.settle(now)
    if (this.stack.at(-1)?.key === key) return
    const isFirst = this.stack.length === 0
    if (isFirst || isAtOnce) {
      this.stack = [{ key, since: now - LAYER_FADE_MS }]
      this.going = []
      return
    }
    const at = this.stack.findIndex(l => l.key === key)
    const others = this.going.filter(l => l.key !== key)
    if (at < 0) {
      this.stack = [...this.stack, { key, since: now }]
      this.going = others
      return
    }
    const above = this.stack.slice(at + 1).map(l => ({ ...l, since: now }))
    this.stack = this.stack.slice(0, at + 1)
    this.going = [...others, ...above]
  }

  /** Lets go of what the end of a fade covered or took away. */
  private settle(now: number): void {
    const isOver = (l: Moved) => now - l.since >= LAYER_FADE_MS
    const top = this.stack.at(-1)
    if (top && isOver(top)) this.stack = [top]
    this.going = this.going.filter(l => !isOver(l))
  }

  /** What to draw, bottom to top, with `ahead` unseen. `isDrawnAgain` says the next draw starts a fade. */
  draw(ahead: readonly string[], now: number): { layers: Layer[]; isDrawnAgain: boolean } {
    this.settle(now)
    const top = this.stack.at(-1)
    const isNewOnTop = this.stack.length > 1 && top !== undefined && !this.drawn.has(top.key)
    if (isNewOnTop) top.since = now
    const seen = new Set([...this.stack, ...this.going].map(l => l.key))
    const layers: Layer[] = [
      ...[...new Set(ahead)].filter(key => !seen.has(key)).map(key => ({ key, opacity: 0 as const })),
      ...this.stack.map(l => ({ key: l.key, opacity: isNewOnTop && l === top ? (0 as const) : (1 as const) })),
      ...this.going.map(l => ({ key: l.key, opacity: 0 as const })),
    ]
    this.drawn = new Set(layers.map(l => l.key))

    return { layers, isDrawnAgain: isNewOnTop }
  }

  /** When the fade under way ends, or null. */
  endsAt(now: number): number | null {
    const ends = [...this.stack.slice(-1), ...this.going].map(l => l.since + LAYER_FADE_MS).filter(at => at > now)

    return ends.length > 0 ? Math.max(...ends) : null
  }
}
