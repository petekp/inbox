// A merge the person pressed in Asks that was not sent: how long its row says so, and which row says it for the agent's
// merge order.

import type { Closed, LastAction, Ledger, PrViews, Session, Turns } from '../../types'
import { isTurnDoneSince } from '../domain/last-actions'
import { isMessagePress, pressesOf } from '../domain/kept-presses'
import { answersMerge, isMergeOf } from '../domain/pr-ask'
import { parseRef } from '../domain/pr-refs'
import { besideNotSent, notSentOf, pressStatus } from './feedback'
import type { Feedback } from './feedback'
import { nextInOrder } from './merge-order'
import { MERGE_ORDER_ID, prMarkId } from './pr-rows'

export const ORDER_PRESSES: readonly string[] = ['pr-merge-order', 'pr-merge-first']

/** Whether `last` is one of the presses `actions` and was not sent, which a row says until the agent's next turn ends. */
export const isMergeUnsent = (last: LastAction | undefined, actions: readonly string[], turns: Turns): boolean =>
  last !== undefined &&
  actions.includes(last.action) &&
  last.delivery?.state === 'failed' &&
  !isTurnDoneSince(last, turns)

type Saved = Pick<Session, 'ledger' | 'lastActions'> & { views: PrViews['views']; turns: Turns }

/** Whether the person closed a question of the agent about a merge of its order since `since`. */
function isMergeQuestionClosed({ closed, prOrder }: Ledger, since: number): boolean {
  const asked = closed.filter(c => c.item?.prAsk === undefined)

  return asked.some(c => prOrder?.refs.some(ref => answersMerge(c, ref, since, parseRef(ref).repo)))
}

/**
 * Whether no row should say any more that `order`, the press of the agent's order, was not sent. None does for an order
 * the agent made since. Nor does one once the person dismissed the row that said it, closed a question about those
 * merges, or sent a message from the row of a pull request the order had come to.
 */
function isReasonOver(order: LastAction, { ledger, lastActions, views }: Saved): boolean {
  const refs = ledger.prOrder?.refs ?? []
  const isOtherOrder = order.needs?.some(need => refs.some(ref => isMergeOf(need, ref))) === false
  const next = nextInOrder(ledger, views, lastActions)
  const reached = next === null ? refs : refs.slice(0, refs.indexOf(next) + 1)
  const presses = reached.flatMap(ref => pressesOf(lastActions[prMarkId(ref)]))
  const isAnswered = presses.some(press => isMessagePress(press) && press.kind !== 'mark' && press.at > order.at)

  return order.dismissedAt !== undefined || isOtherOrder || isAnswered || isMergeQuestionClosed(ledger, order.at)
}

/** Whether the merges of the agent's order were not sent, and a row should still say so. */
export function isOrderUnsent(saved: Saved): boolean {
  const order = saved.lastActions[MERGE_ORDER_ID]
  if (order === undefined || !isMergeUnsent(order, ORDER_PRESSES, saved.turns)) return false

  return nextInOrder(saved.ledger, saved.views, saved.lastActions) !== null && !isReasonOver(order, saved)
}

/** The open row that says the merges of the agent's order were not sent, or null when none does. */
function unsentRow(saved: Saved): string | null {
  const { ledger, lastActions, views } = saved
  if (!isOrderUnsent(saved)) return null
  const next = nextInOrder(ledger, views, lastActions)
  const isOpen = (id: string) => ledger.items.some(i => i.id === id)
  const workRow = ledger.items.find(i => i.prAsk?.is === 'work' && i.prAsk.refs[0] === next)

  return isOpen(MERGE_ORDER_ID) ? MERGE_ORDER_ID : (workRow?.id ?? null)
}

/**
 * `own`, the status of the open row `id`, with why the merges of the agent's order were not sent. The order's row says
 * it, or the row of the next pull request to merge, while that row asks for work and the order has no row of its own.
 */
export function withOrderUnsent(own: Feedback | null, id: string, saved: Saved & { now: number }): Feedback | null {
  const order = saved.lastActions[MERGE_ORDER_ID]
  if (order === undefined || own?.is === 'note') return own
  if (id === MERGE_ORDER_ID) return own?.is === 'notSent' && isReasonOver(order, saved) ? null : own
  const unsent = unsentRow(saved) === id ? notSentOf(pressStatus(MERGE_ORDER_ID, order, saved.turns, saved.now)) : null
  if (unsent === null) return own

  return own?.is === 'local' ? besideNotSent(own, unsent) : unsent
}

/**
 * The press of the agent's order as a Dismiss of row `dismissed` at `now`, or an Undo that opened row `reopened` again,
 * leaves it: no change unless that row says, or said as it was dismissed, that the merges were not sent.
 */
export function orderPressAfter(
  s: Pick<Session, 'ledger' | 'lastActions' | 'prViews' | 'presence'>,
  { dismissed, reopened, now }: { dismissed?: string; reopened?: string; now: number },
): Record<string, LastAction> {
  const order = s.lastActions[MERGE_ORDER_ID]
  if (order === undefined) return {}
  const { dismissedAt, ...said } = order
  const isThatDismiss = (c: Closed) => c.id === reopened && c.at === dismissedAt
  if (reopened !== undefined && s.ledger.closed.some(isThatDismiss)) return { [MERGE_ORDER_ID]: said }
  const isSaidThere =
    dismissed !== undefined && unsentRow({ ...s, views: s.prViews.views, turns: s.presence }) === dismissed

  return isSaidThere ? { [MERGE_ORDER_ID]: { ...order, dismissedAt: now } } : {}
}
