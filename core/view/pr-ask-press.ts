// The buttons of a pull request's row in Asks, and the one message its main button sends: all that one pull request needs,
// or the merges of the agent's order.

import type { LastAction, Ledger, PrAsk, PrView, PrViews } from '../../types'
import { prNumberText } from '../domain/forge'
import {
  checkNeed,
  commentNeed,
  CONFLICT_NEED,
  isReadyToMerge,
  mergeNeed,
  needCounts,
  readyText,
} from '../domain/pr-ask'
import { failingChecks } from '../domain/pr-checks'
import type { PrActionId } from '../domain/presses'
import { prompts, threadsOnYou } from '../domain/prs'
import type { IsThreadSent } from '../domain/prs'
import { mergesOf, needsOutOf, withMovesOut } from './pr-hand-overs'
import { MERGE_ORDER_ID, prCheckId, prMarkId, prThreadId, threadSentIn } from './pr-rows'
import type { PressState } from './feedback'
import { again, lastPressOf, openPrLabel, PR_FIX_LABELS, prRetryOf, retryAction, withOut } from './pr-press'
import type { MergePress, PlannedPrAction, PrAction } from './pr-press'
import type { RowPresses } from './row-presses'

type MainMove = {
  press: { action: MergePress['action'] | 'pr-conflicts' | 'pr-address-all' | 'pr-fix-all'; ref: string }
  label: string
  needs: readonly string[]
}

/** The one press that hands the agent all of `needs`. A single kind of need uses the button the PRs tab has for it. */
function fixMove(ref: string, needs: readonly string[]): MainMove {
  const { conflicts, checks, comments } = needCounts(needs)
  const commentsLabel = comments === 1 ? 'Address' : 'Address all'
  if (checks + comments === 0)
    return { press: { action: 'pr-conflicts', ref }, label: PR_FIX_LABELS['pr-conflicts'], needs }
  if (conflicts + checks === 0) return { press: { action: 'pr-address-all', ref }, label: commentsLabel, needs }
  const label = comments > 0 ? 'Address all' : conflicts > 0 ? 'Fix all' : 'Fix'

  return { press: { action: 'pr-fix-all', ref }, label, needs }
}

/** The buttons that merge. None while no pull request of the row is ready, since a press would send nothing. */
function mergeMoves({ is, refs, needs, ready }: PrAsk): MainMove[] {
  const [first] = refs
  if (first === undefined || ready?.length === 0) return []
  if (is === 'merge') return [{ press: { action: 'pr-merge', ref: first }, label: 'Merge', needs }]
  const only = prNumberText(first)
  const merges = (ready ?? []).map(mergeNeed)
  const alone = refs.length === 1 ? 'Merge' : `Merge ${only}`
  if (merges.length <= 1) return [{ press: { action: 'pr-merge-order', ref: first }, label: alone, needs: merges }]
  const label = merges.length === refs.length ? `Merge all ${refs.length}` : `Merge the first ${merges.length}`

  return [
    { press: { action: 'pr-merge-order', ref: first }, label, needs: merges },
    { press: { action: 'pr-merge-first', ref: first }, label: `Only ${only}`, needs: merges.slice(0, 1) },
  ]
}

/** The buttons that hand the agent what the row asks, the main one first. */
const movesOf = (prAsk: PrAsk): MainMove[] => {
  const [ref] = prAsk.refs
  if (ref === undefined) return []

  return prAsk.is === 'work' ? [fixMove(ref, prAsk.needs)] : mergeMoves(prAsk)
}

/** What the buttons of row `id`, which asks `prAsk`, read of its presses, and of the presses elsewhere that hand over the same. */
export function prAskPresses(id: string, prAsk: PrAsk, presses: PressState, views: PrViews['views']): RowPresses {
  const { refs } = prAsk
  const [ref] = refs
  const row = lastPressOf(presses, id, ref === undefined ? undefined : views[ref]?.fetchedAt)
  const moves = movesOf(prAsk).map(({ press, needs }) => ({ action: press.action, needs }))

  return withMovesOut(row, moves, needsOutOf(refs, views, presses))
}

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

  return withOut(row, [
    ...retryAction(prRetryOf(row.sent, ref, null)),
    ...movesOf(prAsk).map(({ press, label }, n): PlannedPrAction => ({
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
  isSent: IsThreadSent,
  out: ReadonlySet<string>,
  record: RecordPress,
): Sending | null {
  const conflicts = pr.mergeable === 'CONFLICTING' && !out.has(CONFLICT_NEED) ? 1 : 0
  const checks = failingChecks(pr).filter(c => !out.has(checkNeed(c)))
  const threads = threadsOnYou(pr, isSent)
  if (pr.state !== 'OPEN' || conflicts + checks.length + threads.length === 0) return null
  const label = threads.length > 0 ? 'Address all' : conflicts > 0 && checks.length > 0 ? 'Fix all' : 'Fix'
  const needs = [...(conflicts > 0 ? [CONFLICT_NEED] : []), ...checks.map(checkNeed), ...threads.map(commentNeed)]
  const parts = [
    ...checks.map(c => [prCheckId(pr, c), 'check-fix', PR_FIX_LABELS['check-fix']] as const),
    ...threads.map(t => [prThreadId(pr, t), 'thread-address', 'Address'] as const),
  ]

  return {
    text: [
      ...(conflicts > 0 ? [prompts.resolve(pr)] : []),
      ...checks.map(c => prompts.fixCheck(pr, c)),
      ...(threads.length > 0 ? [prompts.address(pr, threads)] : []),
    ].join('\n\n'),
    lasts: {
      ...Object.fromEntries(
        parts.map(([id, action, text]) => [id, { ...record(id, action, text), isWithPr: true as const }]),
      ),
      [prMarkId(pr.ref)]: { ...record(prMarkId(pr.ref), 'pr-fix-all', label), needs },
    },
  }
}

/**
 * Hands the agent the merges of its order as one message that names each head commit. Null when none is left or one can no
 * longer merge.
 */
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
    lasts: { [MERGE_ORDER_ID]: { ...record(MERGE_ORDER_ID, press.action, label), needs: prs.map(mergeNeed) } },
  }
}
