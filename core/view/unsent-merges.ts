// A merge the person pressed in Asks that was not sent: how long its row says so, and which row says it for the agent's
// merge order.

import type { LastAction, Ledger, PrAsk, PrViews, Turns } from '../../types'
import { isTurnDoneSince } from '../domain/last-actions'
import { isMessagePress, pressesOf } from '../domain/kept-presses'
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

type Saved = {
  ledger: Ledger
  lastActions: Record<string, LastAction>
  views: PrViews['views']
  turns: Turns
}

/**
 * Whether the merges of the agent's order were not sent, and the person has done nothing about it since. They have once
 * they dismissed the order's row, or the row of a pull request the order had come to, or sent a message from the row of
 * the next one.
 */
export function isOrderUnsent({ ledger, lastActions, views, turns }: Saved): boolean {
  const order = lastActions[MERGE_ORDER_ID]
  const refs = ledger.prOrder?.refs ?? []
  const next = nextInOrder(ledger, views, lastActions)
  if (order === undefined || next === null || !isMergeUnsent(order, ORDER_PRESSES, turns)) return false
  const rows = [MERGE_ORDER_ID, ...refs.slice(0, refs.indexOf(next) + 1).map(prMarkId)]
  const isDismissed = ledger.closed.some(c => c.how === 'dismissed' && c.at > order.at && rows.includes(c.id))
  const isAnswered = pressesOf(lastActions[prMarkId(next)]).some(p => isMessagePress(p) && p.at > order.at)

  return !isDismissed && !isAnswered
}

/**
 * `own`, the status of the open row that asks `prAsk`, with why the merges of the agent's order were not sent. Only the
 * row of the next pull request to merge says it, while that row asks for work and the order has no row of its own.
 */
export function withOrderUnsent(
  own: Feedback | null,
  prAsk: PrAsk | undefined,
  saved: Saved & { now: number },
): Feedback | null {
  const { ledger, lastActions, views, turns, now } = saved
  const order = lastActions[MERGE_ORDER_ID]
  const isWorkRow = prAsk?.is === 'work' && own?.is !== 'note'
  const isOrderAsked = ledger.items.some(i => i.id === MERGE_ORDER_ID)
  if (!isWorkRow || isOrderAsked || order === undefined || !isOrderUnsent(saved)) return own
  const isNext = nextInOrder(ledger, views, lastActions) === prAsk.refs[0]
  const unsent = isNext ? notSentOf(pressStatus(MERGE_ORDER_ID, order, turns, now)) : null
  if (unsent === null) return own

  return own?.is === 'local' ? besideNotSent(own, unsent) : unsent
}
