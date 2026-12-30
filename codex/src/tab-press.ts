import { earliestOf } from '../../core/view/timing'
import { lastActionKey } from '../../core/view/session-view'
import type { PressOut } from '../../core/view/ui-controller-types'
import type { TabView as View } from './core'
import type { Feedback } from '../../core/view/feedback'
import type { PressKind } from '../../types'
import { localOuts, tabState } from './tab-state'

/** The presses out that the tab draws out. A press it draws applied draws as done, so its row draws no press out. */
const pressesOut = (): PressOut[] => Object.values(tabState.ui.pressesOut).filter(p => !localOuts.get(p.pressId)?.shown)

/**
 * The latest press out on row `id`, or null: its action, so its button draws as out before the view says so, which is
 * null for a reply, since a reply is never out, and what the tab keeps of it in `localOuts`.
 */
export function outOn(id: string): { action: string | null; pending: Feedback | null; kind: PressKind | null } | null {
  const out = pressesOut()
    .filter(p => p.rowId === id)
    .pop()
  if (!out) return null
  const local = localOuts.get(out.pressId)

  return {
    action: out.isReply ? null : out.action,
    pending: local?.pending ?? null,
    kind: local?.kind ?? null,
  }
}

/** Whether a press of `action` on PR row `id` is out, also under a later press on that row, such as an open. */
export const isPrPressOut = (id: string, action: string): boolean =>
  pressesOut().some(p => p.rowId === id && p.action === action)

/** Whether a press on row `id` is out, drawn out or drawn applied, or was just answered. */
export const isPressedRow = (id: string): boolean =>
  Object.values(tabState.ui.pressesOut).some(p => p.rowId === id) || tabState.answeredRows.has(id)

/** Whether an Undo on row or PR `id` is out. */
export const isUndoing = (id: string): boolean =>
  pressesOut().some(p => p.rowId === id && (p.action === 'undo' || p.action === 'pr-undo'))

/** The rows and PRs whose Undo is out. */
export const undoingIds = (): Set<string> =>
  new Set(pressesOut().flatMap(p => (p.action === 'undo' || p.action === 'pr-undo' ? [p.rowId] : [])))

/** When the oldest press out began, or null while none is out. */
export const sendingSince = (): number | null => earliestOf(pressesOut().map(p => p.at))

/**
 * The status the tab draws for its Local press while the press is out: the press's pending result, until a view shows
 * the server's record of the press, which then draws as in the other looks, such as "Starting a re-run of CI…" after
 * "Refreshing PR #12…". Null for a message, and once a view shows the press. With `isUnderLatest`, a Local press
 * under the row's latest press counts too, for a latest press that keeps the status the row drew before it.
 */
export function outPending(v: View | null, id: string, isUnderLatest = false): Feedback | null {
  const outs = pressesOut().filter(p => p.rowId === id)
  const looked = isUnderLatest ? outs : outs.slice(-1)
  const out = looked.filter(p => localOuts.get(p.pressId)?.pending != null).pop()
  const pending = out ? localOuts.get(out.pressId)?.pending : null
  if (!out || !pending) return null

  return lastActionKey(v, id) === out.lastBefore ? pending : null
}
