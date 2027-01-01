import { messageEndsAt } from '../../core/view/message-ends'
import type { ListInput } from '../../core/view/timing'

/** Why a press was not applied, for a page that no longer draws the press's row. It shows for a while, or until a move. */
export class RefusalNotice {
  private refusal: { blockId: string; reason: string; at: number } | null = null

  note(blockId: string, reason: string, now: number): void {
    this.refusal = { blockId, reason, at: now }
  }

  forget(): void {
    this.refusal = null
  }

  /**
   * What a draw shows at `now`, and when that ends, or null while the row itself is drawn and says it. `listInput` is the
   * person's use of the page drawn.
   */
  draw(
    isRowDrawn: (blockId: string) => boolean,
    listInput: ListInput | null,
    now: number,
  ): { text: string; endsAt: number } | null {
    if (this.refusal === null) return null
    const { blockId, reason, at } = this.refusal
    const endsAt = messageEndsAt(at, listInput, now)

    return endsAt === null || isRowDrawn(blockId) ? null : { text: reason, endsAt }
  }
}
