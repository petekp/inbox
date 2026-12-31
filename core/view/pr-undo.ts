import type { LastAction, Ledger, PrViews } from '../../types'
import { lastOfKept } from '../domain/kept-presses'
import { PR_READ_FIRST_LABELS } from './pr-press'
import { prMarkId, prRowOf } from './pr-rows'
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
 * The row's last press once `dismissed` is undone: the presses the row kept, and the person's last Ask again, which still
 * holds back the next one. Null when it has neither.
 */
function pressBeforeDismiss(dismissed: LastAction): LastAction | null {
  const at = dismissed.reviewAskedAt
  const kept = lastOfKept(dismissed.earlierPresses)
  if (at === undefined) return kept ?? null

  return kept
    ? { ...kept, reviewAskedAt: at }
    : { kind: 'handoff', action: 'pr-ask-review', text: PR_READ_FIRST_LABELS['pr-ask-review'], at }
}

/**
 * What Undo of the Dismiss `dismissed` makes of the PR's rows. Its own row reads `pressBeforeDismiss`. When that press
 * is still held, each comment and check it is also on holds it again, since the Dismiss had marked it not sent there.
 */
export function rowsBeforeDismiss(
  lastActions: Record<string, LastAction>,
  ref: string,
  dismissed: LastAction,
): { lasts: Record<string, LastAction>; drop: string[] } {
  const markId = prMarkId(ref)
  const before = pressBeforeDismiss(dismissed)
  if (before === null) return { lasts: {}, drop: [markId] }
  if (before.delivery?.state !== 'held') return { lasts: { [markId]: before }, drop: [] }
  const { previous: _, ...delivery } = before.delivery
  const heldBack = Object.entries(lastActions).filter(
    ([id, last]) =>
      id !== markId && prRowOf(id)?.ref === ref && last.at === before.at && last.delivery?.state === 'failed',
  )
  const others = heldBack.map(([id, last]) => [id, { ...last, delivery }] as const)

  return { lasts: { [markId]: before, ...Object.fromEntries(others) }, drop: [] }
}

/**
 * Undo on a settled PR block: the PR back on the tab, and its Dismiss record gone, as `rowsBeforeDismiss` says. Null
 * when the PR is on the tab, no Dismiss took it off, or the session no longer keeps its view, as `isViewKept` says.
 */
export function undoneDismiss(
  ledger: Ledger,
  prState: PrViews,
  lastActions: Record<string, LastAction>,
  ref: string,
): { ledger: Ledger; lasts: Record<string, LastAction>; drop: string[] } | null {
  const dismissed = dismissal(lastActions, ref)
  const isOnTab = trackedPrRefs(prState, ledger).has(ref)
  if (dismissed === null || isOnTab || prState.views[ref] === undefined) return null

  return {
    ledger: withUndismissed(ledger, ref, dismissed.isUnlinked !== true),
    ...rowsBeforeDismiss(lastActions, ref, dismissed),
  }
}
