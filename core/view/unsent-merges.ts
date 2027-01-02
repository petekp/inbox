// A merge the person pressed in Asks that was not sent: how long its row says so, and which row says it for the agent's
// merge order.

import type { LastAction, PrViews, Session, Turns } from '../../types'
import { isTurnDoneSince } from '../domain/last-actions'
import { isMessagePress, pressesOf } from '../domain/kept-presses'
import { isMergeOf } from '../domain/pr-ask'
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

/**
 * Whether the merges of the agent's order were not sent, and a row should still say so. None does for an order the agent
 * made since, or once the person dismissed the row that said it or sent a message from the row of a pull request the
 * order had come to.
 */
export function isOrderUnsent({ ledger, lastActions, views, turns }: Saved): boolean {
  const order = lastActions[MERGE_ORDER_ID]
  const refs = ledger.prOrder?.refs ?? []
  const next = nextInOrder(ledger, views, lastActions)
  if (order === undefined || next === null || !isMergeUnsent(order, ORDER_PRESSES, turns)) return false
  const isOtherOrder = order.needs?.some(need => refs.some(ref => isMergeOf(need, ref))) === false
  const reached = refs.slice(0, refs.indexOf(next) + 1).flatMap(ref => pressesOf(lastActions[prMarkId(ref)]))
  const isAnswered = reached.some(press => isMessagePress(press) && press.kind !== 'mark' && press.at > order.at)

  return order.dismissedOn === undefined && !isOtherOrder && !isAnswered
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
 * `own`, the status of the open row `id`, with why the merges of the agent's order were not sent. Only the row of the
 * next pull request to merge says it, while that row asks for work and the order has no row of its own.
 */
export function withOrderUnsent(own: Feedback | null, id: string, saved: Saved & { now: number }): Feedback | null {
  const order = saved.lastActions[MERGE_ORDER_ID]
  if (id === MERGE_ORDER_ID || order === undefined || own?.is === 'note' || unsentRow(saved) !== id) return own
  const unsent = notSentOf(pressStatus(MERGE_ORDER_ID, order, saved.turns, saved.now))
  if (unsent === null) return own

  return own?.is === 'local' ? besideNotSent(own, unsent) : unsent
}

/**
 * The press of the agent's order as Dismiss on row `dismissed`, or Undo that opened row `reopened` again, leaves it: no
 * change unless that row says, or said, that its merges were not sent.
 */
export function orderPressAfter(
  s: Pick<Session, 'ledger' | 'lastActions' | 'prViews' | 'presence'>,
  { dismissed, reopened }: { dismissed?: string; reopened?: string },
): Record<string, LastAction> {
  const order = s.lastActions[MERGE_ORDER_ID]
  if (order === undefined) return {}
  const { dismissedOn, ...said } = order
  if (reopened !== undefined && reopened === dismissedOn) return { [MERGE_ORDER_ID]: said }
  const isSaidThere =
    dismissed !== undefined && unsentRow({ ...s, views: s.prViews.views, turns: s.presence }) === dismissed

  return isSaidThere ? { [MERGE_ORDER_ID]: { ...order, dismissedOn: dismissed } } : {}
}
