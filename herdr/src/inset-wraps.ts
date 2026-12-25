import { HEIGHT_SETTLE_MS } from '../../core/view/springs'

/** What reads the inset each line wraps at, and a view of it that reads without moving a line. */
export type WrapsAt = { wrapOf: (id: string, inset: number, now: number) => number; peeking: () => WrapsAt }

/** A line's inset, the inset its wrap keeps, and until when it keeps it. */
type Kept = { inset: number; kept: number; until: number; drawnIn: number }

/**
 * The inset each line's words wrap at while its left edge springs to a new inset. Padding cannot glide, so a line wraps
 * at one width or the other. One that moves in wraps at its new, narrower width at once. One that moves out keeps its
 * narrower width until its spring has come to rest, so its words never reach past the panel's right edge while it slides.
 */
export class InsetWraps {
  private lines = new Map<string, Kept>()
  private draw = 0
  /** When a line next lets go of the inset its wrap kept, or null. */
  nextAt: number | null = null

  /** The inset line `id`, drawn at `inset` in the draw at `now`, wraps at. A line drawn for the first time is at rest. */
  wrapOf(id: string, inset: number, now: number): number {
    const was = this.lines.get(id)
    const isMoved = was !== undefined && was.inset !== inset
    const line =
      was === undefined
        ? { inset, kept: inset, until: now, drawnIn: this.draw }
        : isMoved
          ? { inset, kept: Math.max(inset, keptAt(was, now)), until: now + HEIGHT_SETTLE_MS, drawnIn: this.draw }
          : { ...was, drawnIn: this.draw }
    this.lines.set(id, line)

    return keptAt(line, now)
  }

  /**
   * The insets lines would wrap at if they moved to the insets asked in this draw, read without moving them. A line not
   * drawn before is at rest at the inset asked.
   */
  peeking(): WrapsAt {
    const view: WrapsAt = {
      wrapOf: (id, inset, now) => {
        const was = this.lines.get(id)
        if (was === undefined) return inset

        return was.inset === inset ? keptAt(was, now) : Math.max(inset, keptAt(was, now))
      },
      peeking: () => view,
    }

    return view
  }

  /** Starts a draw. */
  begin(): void {
    this.draw += 1
  }

  /** Ends a draw: forgets each line it did not draw, and sets `nextAt`. */
  drew(now: number): void {
    const ends: number[] = []
    for (const [id, line] of this.lines)
      if (line.drawnIn !== this.draw) this.lines.delete(id)
      else if (keptAt(line, now) !== line.inset) ends.push(line.until)
    this.nextAt = ends.length === 0 ? null : Math.min(...ends)
  }
}

const keptAt = (line: Kept, now: number): number => (now < line.until ? line.kept : line.inset)
