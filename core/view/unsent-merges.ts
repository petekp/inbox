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
  now: number
}

/**
 * `own`, the status of the open row that asks `prAsk`, with why the merges of the agent's order were not sent. Only the
 * row of the next pull request to merge says it, while that row asks for work and the order has no row of its own. A
 * message the person sends from the row later takes its place.
 */
export function withOrderUnsent(own: Feedback | null, prAsk: PrAsk | undefined, saved: Saved): Feedback | null {
  const { ledger, lastActions, views, turns, now } = saved
  const order = lastActions[MERGE_ORDER_ID]
  const [ref] = prAsk?.refs ?? []
  if (prAsk?.is !== 'work' || ref === undefined || order === undefined || own?.is === 'note') return own
  if (!isMergeUnsent(order, ORDER_PRESSES, turns) || ledger.items.some(i => i.id === MERGE_ORDER_ID)) return own
  const isNext = nextInOrder(ledger, views, lastActions) === ref
  const isAnswered = pressesOf(lastActions[prMarkId(ref)]).some(p => isMessagePress(p) && p.at > order.at)
  const unsent = isNext && !isAnswered ? notSentOf(pressStatus(MERGE_ORDER_ID, order, turns, now)) : null
  if (unsent === null) return own

  return own?.is === 'local' ? besideNotSent(own, unsent) : unsent
}
