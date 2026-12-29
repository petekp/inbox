/**
 * Whether a later click of a quick run opens or closes `turns` again. It does when the run began on that same row or
 * fold. Anything else under the pointer may have moved there with the first click, so the click is dropped.
 */
export const turnsAgain = (startedOn: string | null, turns: string | null): boolean =>
  startedOn !== null && startedOn === turns

/** Decides which clicks act in a look whose clicks carry a count: 1, 2, 3 and on through a quick run, and 0 for a key. */
export class ClickRun {
  private startedOn: string | null = null

  /**
   * Whether click `count` acts. `turns` is the row or fold it opens or closes in place, or null for a click that does
   * anything else, such as send an answer or open a page.
   */
  takes(count: number, turns: string | null): boolean {
    if (count > 1) return turnsAgain(this.startedOn, turns)
    if (count === 1) this.startedOn = turns

    return true
  }
}
