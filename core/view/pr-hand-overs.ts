// What each press hands the agent, as the needs of its pull request, so that no press hands over again what the agent
// still has from another one.

import type { LastAction, Ledger, PrView, PrViews } from '../../types'
import { isMessagePress, pressesOf } from '../domain/kept-presses'
import { checkNeed, commentNeed, CONFLICT_NEED, mergeNeed, workNeeds } from '../domain/pr-ask'
import { failingChecks } from '../domain/pr-checks'
import { checkKey, threadsOnYou } from '../domain/prs'
import type { PressState } from './feedback'
import { lastPressOf } from './pr-press'
import type { MergePress, PrPress } from './pr-press'
import { MERGE_ORDER_ID, prCheckId, prMarkId, prThreadId, threadSentIn } from './pr-rows'
import type { RowPresses } from './row-presses'

type Needs = ReadonlySet<string>

/** What the agent still has of `pr` from the presses on its row, on its comments and checks, and on the merge order's row. */
function needsOut(pr: PrView, presses: PressState): Needs {
  const outOn = (rowId: string): LastAction[] => {
    const { last, out } = lastPressOf(presses, rowId, pr.fetchedAt)

    return pressesOf(last).filter(press => isMessagePress(press) && out.includes(press.action))
  }
  const isOut = (rowId: string, action: PrPress['action']) => outOn(rowId).some(press => press.action === action)

  return new Set([
    ...[prMarkId(pr.ref), MERGE_ORDER_ID].flatMap(outOn).flatMap(press => press.needs ?? []),
    ...failingChecks(pr)
      .filter(c => isOut(prCheckId(pr, c), 'check-fix'))
      .map(checkNeed),
    ...pr.threads.filter(t => isOut(prThreadId(pr, t), 'thread-address')).map(commentNeed),
  ])
}

/** `needsOut` of each pull request of `refs`. */
export const needsOutOf = (refs: readonly string[], views: PrViews['views'], presses: PressState): Needs =>
  new Set(refs.flatMap(ref => (views[ref] ? [...needsOut(views[ref], presses)] : [])))

/**
 * Whether the agent still has what the press of `action` hands over. The merges of an order go in one message or not at
 * all, so it has them once it has any: sent beside an earlier merge, the later ones could go when that one is refused.
 */
const isWorkOut = (action: string, needs: readonly string[], out: Needs): boolean =>
  action === 'pr-merge-order'
    ? needs.some(need => out.has(need))
    : needs.length > 0 && needs.every(need => out.has(need))

/** `row` with each action of `moves` out too while the agent has its work from other presses. */
export const withMovesOut = (
  row: RowPresses,
  moves: readonly { action: string; needs: readonly string[] }[],
  out: Needs,
): RowPresses => {
  const added = moves.filter(m => !row.out.includes(m.action) && isWorkOut(m.action, m.needs, out)).map(m => m.action)

  return added.length === 0 ? row : { ...row, out: [...row.out, ...added] }
}

/** The presses on the row of `pr` itself, with the conflict's and the merge's button out while another press has it. */
export function prMarkPresses(pr: PrView, presses: PressState): RowPresses {
  const moves = [
    { action: 'pr-conflicts', needs: [CONFLICT_NEED] },
    { action: 'pr-merge', needs: [mergeNeed(pr)] },
  ]

  return withMovesOut(lastPressOf(presses, prMarkId(pr.ref), pr.fetchedAt), moves, needsOut(pr, presses))
}

/** The pull requests that `press` on the order's row merges, in order, or none once one of them can no longer merge. */
export function mergesOf(press: MergePress, ledger: Ledger, views: PrViews['views']): PrView[] {
  const prAsk = ledger.items.find(i => i.id === MERGE_ORDER_ID)?.prAsk
  if (prAsk?.refs[0] !== press.ref) return []
  const refs = press.action === 'pr-merge-first' ? [press.ref] : (prAsk.ready ?? []).map(({ ref }) => ref)
  const prs = refs.flatMap(ref => views[ref] ?? [])

  return prs.length === refs.length ? prs : []
}

/** What `press` would hand the agent now. Empty for a press that hands over no work of a pull request. */
function needsOfPress(press: PrPress, ledger: Ledger, views: PrViews['views'], lastActions: PressState['lastActions']) {
  const pr = 'ref' in press ? views[press.ref] : undefined
  if (!pr) return []
  const isSent = threadSentIn(lastActions)
  switch (press.action) {
    case 'pr-conflicts':
      return [CONFLICT_NEED]
    case 'pr-address-all':
      return threadsOnYou(pr, isSent).map(commentNeed)
    case 'pr-fix-all':
      return workNeeds(pr, isSent)
    case 'pr-merge':
      return [mergeNeed(pr)]
    case 'pr-merge-order':
    case 'pr-merge-first':
      return mergesOf({ action: press.action, ref: press.ref }, ledger, views).map(mergeNeed)
    case 'check-fix':
      return failingChecks(pr)
        .filter(c => checkKey(c) === press.check)
        .map(checkNeed)
    default:
      return []
  }
}

/** Whether the agent still has the work of `press`, from any press. */
export function isHandedOver(
  press: PrPress,
  { ledger, prViews: { views } }: { ledger: Ledger; prViews: PrViews },
  presses: PressState,
): boolean {
  const refs =
    'ref' in press ? [press.ref, ...(ledger.items.find(i => i.id === MERGE_ORDER_ID)?.prAsk?.refs ?? [])] : []

  const needs = needsOfPress(press, ledger, views, presses.lastActions)

  return isWorkOut(press.action, needs, needsOutOf(refs, views, presses))
}
