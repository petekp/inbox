import { ENTER_FADE_MS, isMoving, moveMs } from '../../core/view/row-motion'
import { PRESS_GUARD_MS } from '../../core/view/timing'
import { isOpenRow, type Block, type Button, type RowBlock } from './blocks'
import { swapEndsAt } from './form-swap'
import type { FormSwap } from './form-swap'
import { asksOf, isSameAsk } from './rewritten-row'
import type { Asks } from './rewritten-row'
import type { Tracks } from './tracks'

/** An open row's buttons that wait, and until when. `asks` is what the row asked as it opened. */
export type RowLock = { rowId: string; asks: Asks; buttonIds: ReadonlySet<string>; until: number }

const UNDOES: ReadonlySet<string> = new Set(['undo', 'pr-undo'])

/** Whether a button takes a press back, as Undo and Cancel do. */
export const isUndo = ({ does }: Button): boolean => does.is === 'press' && UNDOES.has(does.press.action)

/**
 * Whether a button answers, sends, settles or puts its row off. One that folds, opens, copies, goes somewhere or takes a
 * press back does not.
 */
export const isLockable = (button: Button): boolean =>
  button.does.is === 'send' ||
  (button.does.is === 'press' && button.does.kind !== 'local' && !isUndo(button)) ||
  (button.does.is === 'view' && 'putOff' in button.does.change)

/**
 * When the lines of an open row the agent rewrote show whole, or a fade after they start while their height is not measured.
 * 0 when none fade in, or when they ask the same, as after a text field closes.
 */
function rewriteShownAt(swap: FormSwap | null, asks: Asks): number {
  if (swap === null || swap.from.settled !== null || !isOpenRow(swap.from)) return 0
  if (isSameAsk(asksOf(swap.from), asks)) return 0
  const endsAt = swapEndsAt(swap)

  return endsAt === Infinity ? swap.showsAt + ENTER_FADE_MS : endsAt
}

/**
 * The lock on the open row of `blocks`, drawn at `now`, or null when no row is open. It holds until the row's opening
 * move ends, and for `PRESS_GUARD_MS` after it opened in another row's place, or after `movedAt`, the person's last press
 * or move. Its end is set in the draw that opens the row, and in the one where an open row asks another question. A row the
 * agent rewrote stays locked until its new lines show whole.
 */
export function rowLockOf(
  last: RowLock | null,
  blocks: readonly Block[],
  { rows }: Tracks,
  movedAt: number,
  now: number,
): RowLock | null {
  const row = blocks.find((b): b is RowBlock => b.kind === 'row' && isOpenRow(b) && b.settled === null)
  if (row === undefined) return null
  const asks = asksOf(row)
  const buttonIds = new Set([...row.buttons, ...(row.field?.buttons ?? [])].filter(isLockable).map(b => b.id))
  const tracked = rows.get(row.id)
  const shownAt = rewriteShownAt(tracked?.swap ?? null, asks)
  if (last?.rowId === row.id && isSameAsk(last.asks, asks))
    return { ...last, asks, buttonIds, until: Math.max(last.until, shownAt) }
  const track = tracked?.track
  const opensAt = track && isMoving(track.state) ? track.since + moveMs(track) : now
  const guardedFrom = last !== null ? now : movedAt

  return { rowId: row.id, asks, buttonIds, until: Math.max(opensAt, shownAt, guardedFrom + PRESS_GUARD_MS) }
}

/** Tells whether the press that ends in a click began while its button was locked, which `ClickEvent` does not say. */
export class ClickStart {
  private lockedId: string | null = null

  /** Takes button `id`, which the pointer went down on, and whether it `isLocked`. */
  begins({ id }: Button, isLocked: boolean): void {
    this.lockedId = isLocked ? id : null
  }

  /** Whether click `count` of a run on button `id` began while it was not locked. A key's click, count 0, has no start. */
  isOpen({ id }: Button, count: number): boolean {
    return count === 0 || this.lockedId !== id
  }
}

/** Whether the reply of row `rowId` waits at `now`, as its Send does. */
export const isSendLockedOn = (lock: RowLock | null, rowId: string, now: number): boolean =>
  lock !== null && lock.rowId === rowId && now < lock.until

/** Whether `button` is locked at `now`. */
export const isLocked = (lock: RowLock | null, { id }: Pick<Button, 'id'>, now: number): boolean =>
  lock !== null && now < lock.until && lock.buttonIds.has(id)
