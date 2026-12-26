import type { LastAction, Ledger, PrViews } from '../../types'
import { prMarkId } from './pr-rows'
import { dismissal, trackedPrRefs } from './pr-views'

/**
 * `ledger` with a dismissed PR back on the PRs tab: no longer dismissed from the agent's order, and linked when it was
 * linked or when the order no longer ranks it, so Undo brings back even a PR only an order since cleared ranked.
 */
export function withUndismissed(ledger: Ledger, ref: string, wasLinked: boolean): Ledger {
  const order = ledger.prOrder
  const isDismissedFromOrder = order?.dismissed.includes(ref) === true
  const isRanked = order?.refs.includes(ref) === true
  const isLinked = (wasLinked || !isRanked) && !ledger.prs.includes(ref)

  return {
    ...ledger,
    prs: isLinked ? [...ledger.prs, ref] : ledger.prs,
    prOrder: order && isDismissedFromOrder ? { ...order, dismissed: order.dismissed.filter(r => r !== ref) } : order,
  }
}

/**
 * Undo on a settled PR block: the PR back on the tab, and its Dismiss record dropped. Null when the PR is on the tab, no
 * Dismiss took it off, or the session no longer keeps its view, as `isViewKept` says.
 */
export function undoneDismiss(
  ledger: Ledger,
  prState: PrViews,
  lastActions: Record<string, LastAction>,
  ref: string,
): { ledger: Ledger; drop: string[] } | null {
  const dismissed = dismissal(lastActions, ref)
  const isOnTab = trackedPrRefs(prState, ledger).has(ref)
  if (dismissed === null || isOnTab || prState.views[ref] === undefined) return null

  return { ledger: withUndismissed(ledger, ref, dismissed.isUnlinked !== true), drop: [prMarkId(ref)] }
}
