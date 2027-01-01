import { messageEndsAt, messageWakeAt } from '../../core/view/message-ends'
import type { ListInput } from '../../core/view/timing'

/** Why a press was not applied, for a page that no longer draws the press's row. It shows for a while, or until a move. */
export class RefusalNotice {
  private refusal: { blockId: string; reason: string; at: number } | null = null
  /** Whether only a pointer that rests on the note kept it in the last draw, so the pointer leaving draws again. */
  waitsForPointer = false

  note(blockId: string, reason: string, now: number): void {
    this.refusal = { blockId, reason, at: now }
  }

  forget(): void {
    this.refusal = null
    this.waitsForPointer = false
  }

  /**
   * What a draw shows at `now`, and when it draws again for that, or null while the row itself is drawn and says it.
   * `listInput` is the person's use of the page drawn.
   */
  draw(
    isRowDrawn: (blockId: string) => boolean,
    listInput: ListInput | null,
    now: number,
  ): { text: string; wakeAt: number | null } | null {
    this.waitsForPointer = false
    if (this.refusal === null) return null
    const { blockId, reason, at } = this.refusal
    const isOver = messageEndsAt(at, listInput, now) === null
    if (isOver || isRowDrawn(blockId)) return null
    const wakeAt = messageWakeAt(at, listInput, now)
    this.waitsForPointer = wakeAt === null

    return { text: reason, wakeAt }
  }
}
