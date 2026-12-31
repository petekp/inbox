// The buttons of a pull request's row in Asks, and the one message its main button sends: all that one pull request needs,
// or the merges of the agent's order.

import type { LastAction, Ledger, PrAsk, PrView, PrViews } from '../../types'
import { prNumberText } from '../domain/forge'
import { isReadyToMerge, needCounts, readyText } from '../domain/pr-ask'
import { failingChecks } from '../domain/pr-checks'
import type { PrActionId } from '../domain/presses'
import { prompts, threadsOnYou } from '../domain/prs'
import { MERGE_ORDER_ID, prCheckId, prMarkId, prThreadId, threadSentIn } from './pr-rows'
import type { PressState } from './feedback'
import { again, lastPressOf, openPrLabel, PR_FIX_LABELS, prRetryOf, retryAction, withOut } from './pr-press'
import type { MergePress, PlannedPrAction, PrAction } from './pr-press'
import type { RowPresses } from './row-presses'

type MainMove = {
  press: { action: MergePress['action'] | 'pr-conflicts' | 'pr-address-all' | 'pr-fix-all'; ref: string }
  label: string
}

/** The one press that hands the agent all of `needs`. A single kind of need uses the button the PRs tab has for it. */
function fixMove(ref: string, needs: readonly string[]): MainMove {
  const { conflicts, checks, comments } = needCounts(needs)
  const commentsLabel = comments === 1 ? 'Address' : 'Address all'
  if (checks + comments === 0) return { press: { action: 'pr-conflicts', ref }, label: PR_FIX_LABELS['pr-conflicts'] }
  if (conflicts + checks === 0) return { press: { action: 'pr-address-all', ref }, label: commentsLabel }
  const label = comments > 0 ? 'Address all' : conflicts > 0 ? 'Fix all' : 'Fix'

  return { press: { action: 'pr-fix-all', ref }, label }
}

function mergeMoves({ is, refs, ready = [] }: PrAsk): MainMove[] {
  const [first] = refs
  if (first === undefined) return []
  if (is === 'merge' || refs.length === 1) {
    const action = is === 'merge' ? 'pr-merge' : 'pr-merge-order'

    return [{ press: { action, ref: first }, label: 'Merge' }]
  }
  const only = prNumberText(first)
  if (ready.length <= 1) return [{ press: { action: 'pr-merge-order', ref: first }, label: `Merge ${only}` }]
  const label = ready.length === refs.length ? `Merge all ${refs.length}` : `Merge the first ${ready.length}`

  return [
    { press: { action: 'pr-merge-order', ref: first }, label },
    { press: { action: 'pr-merge-first', ref: first }, label: `Only ${only}` },
  ]
}

/** What the buttons of row `id`, which asks `prAsk`, read of its presses. */
export const prAskPresses = (
  id: string,
  { refs: [ref] }: PrAsk,
  presses: PressState,
  views: PrViews['views'],
): RowPresses => lastPressOf(presses, id, ref === undefined ? undefined : views[ref]?.fetchedAt)

const openMove = (ref: string): PlannedPrAction => ({
  press: { action: 'pr-open', ref },
  label: openPrLabel(ref),
  kind: 'local',
  emphasis: 'normal',
  icon: 'open',
  hotkey: 'o',
})

/** The buttons of the row that asks `prAsk`, before its Dismiss. They keep their labels while a press is out. */
export function prAskActions(prAsk: PrAsk, row: RowPresses): PrAction[] {
  const [ref] = prAsk.refs
  if (ref === undefined) return []
  const moves = prAsk.is === 'work' ? [fixMove(ref, prAsk.needs)] : mergeMoves(prAsk)

  return withOut(row, [
    ...retryAction(prRetryOf(row.sent, ref, null)),
    ...moves.map(({ press, label }, n): PlannedPrAction => ({
      press,
      label: again(row, press.action, label),
      kind: 'handoff',
      emphasis: n === 0 ? 'primary' : 'normal',
      hotkey: n === 0 ? 'a' : 'b',
    })),
    ...(prAsk.is === 'order' ? [] : [openMove(ref)]),
  ])
}

type RecordPress = (rowId: string, action: PrActionId, text: string) => LastAction
/** What a press sends, and the last action of each row it is on. */
type Sending = { text: string; lasts: Record<string, LastAction> }

/**
 * Hands the agent the conflict, each failed check and each comment that waits, as one message, without what an earlier
 * press handed over and the agent still has to do. Null with none left.
 */
export function fixAllSend(
  pr: PrView,
  { lastActions, turns, now }: Pick<PressState, 'lastActions' | 'now'> & Partial<Pick<PressState, 'turns'>>,
  record: RecordPress,
): Sending | null {
  const isOut = (rowId: string, action: PrActionId) =>
    turns !== undefined && lastPressOf({ lastActions, turns, now }, rowId, pr.fetchedAt).out.includes(action)
  const conflicts = pr.mergeable === 'CONFLICTING' && !isOut(prMarkId(pr.ref), 'pr-conflicts') ? 1 : 0
  const checks = failingChecks(pr).filter(c => !isOut(prCheckId(pr, c), 'check-fix'))
  const threads = threadsOnYou(pr, threadSentIn(lastActions))
  if (pr.state !== 'OPEN' || conflicts + checks.length + threads.length === 0) return null
  const label = threads.length > 0 ? 'Address all' : conflicts > 0 && checks.length > 0 ? 'Fix all' : 'Fix'
  const ids = [
    ...checks.map(c => [prCheckId(pr, c), 'check-fix', PR_FIX_LABELS['check-fix']] as const),
    ...threads.map(t => [prThreadId(pr, t), 'thread-address', 'Address'] as const),
    [prMarkId(pr.ref), 'pr-fix-all', label] as const,
  ]

  return {
    text: [
      ...(conflicts > 0 ? [prompts.resolve(pr)] : []),
      ...checks.map(c => prompts.fixCheck(pr, c)),
      ...(threads.length > 0 ? [prompts.address(pr, threads)] : []),
    ].join('\n\n'),
    lasts: Object.fromEntries(ids.map(([id, action, text]) => [id, record(id, action, text)])),
  }
}

/** The pull requests that `press` on the order's row merges, in order, or none once one of them can no longer merge. */
function mergesOf(press: MergePress, ledger: Ledger, views: PrViews['views']): PrView[] {
  const prAsk = ledger.items.find(i => i.id === MERGE_ORDER_ID)?.prAsk
  if (prAsk?.refs[0] !== press.ref) return []
  const refs = press.action === 'pr-merge-first' ? [press.ref] : (prAsk.ready ?? []).map(({ ref }) => ref)
  const prs = refs.flatMap(ref => views[ref] ?? [])

  return prs.length === refs.length ? prs : []
}

/** Hands the agent the merges of its order, as one message that names each head commit. Null when one can no longer merge. */
export function mergeOrderSend(
  press: MergePress,
  { ledger, views, lastActions }: { ledger: Ledger; views: PrViews['views']; lastActions: Record<string, LastAction> },
  record: RecordPress,
): Sending | null {
  const isSent = threadSentIn(lastActions)
  const prs = mergesOf(press, ledger, views)
  if (prs.length === 0 || prs.some(pr => !pr.headSha || !isReadyToMerge(pr, isSent))) return null
  const label = prs.length === 1 ? 'Merge' : `Merge ${prs.length}`

  return {
    text: prs.map(pr => prompts.merge(pr, readyText(pr, isSent))).join('\n\n'),
    lasts: { [MERGE_ORDER_ID]: record(MERGE_ORDER_ID, press.action, label) },
  }
}
