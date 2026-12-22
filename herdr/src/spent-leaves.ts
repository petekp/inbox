import type { Block, Button } from './blocks'
import { HOLD_MS } from './block-glide'

/**
 * When each spent Undo's leave first drew, by button id. A busy app can draw a leave long after its row read Queued, so
 * the leave is timed from that draw: the button fades out from where it shows over its whole fade, then its place
 * closes. A button whose leave has ended stays gone while its row still lists it.
 */
export class SpentLeaves {
  private firstDrawn = new Map<string, number>()

  /** `blocks` with each leaving spent Undo's `leftAt` set to its leave's first draw, less those whose leave has ended. */
  drew(blocks: Block[], now: number, isFirst: boolean): Block[] {
    if (isFirst) this.firstDrawn = new Map()
    const seen = new Map<string, number>()
    const timed = (b: Button): Button[] => {
      const firstAt = b.isSpent ? (this.firstDrawn.get(b.id) ?? (b.leftAt === undefined ? undefined : now)) : undefined
      if (firstAt === undefined) return [b]
      seen.set(b.id, firstAt)

      return now >= firstAt + HOLD_MS ? [] : [{ ...b, leftAt: firstAt }]
    }
    const drawn = blocks.map(b => {
      if (b.kind !== 'row' || !b.buttons.some(x => x.isSpent)) return b
      return { ...b, buttons: b.buttons.flatMap(timed) }
    })
    this.firstDrawn = seen

    return drawn
  }
}
