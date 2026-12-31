// The agent's merge order, as far as it still stands: which pull requests are left of it, and what holds each one up.

import type { PrAsk, Session } from '../../types'
import { capitalized } from '../domain/press-labels'
import { prName } from '../domain/forge'
import { dismissal, ownOpenPrs, prCloseOf, trackedPrRefs } from './pr-views'

type OrderSession = Pick<Session, 'ledger' | 'prViews' | 'lastActions'>
/** Why the session cannot ask for the merge of a pull request of the order, whatever its checks and comments say. */
export type OrderHold = NonNullable<PrAsk['holds']>[string]
type Standing = { ref: string; hold: OrderHold | null }

function hasEnded({ prViews, lastActions }: OrderSession, ref: string): boolean {
  const view = prViews.views[ref]
  if (view) return view.state !== 'OPEN'
  const mark = dismissal(lastActions, ref)

  return mark !== null && prCloseOf(mark).how !== 'dismissed'
}

/**
 * What is left of the agent's merge order, in order. Only a merged or closed pull request leaves it. One the person
 * dismissed stays while others come after it, since the Dismiss does not say that those may merge without it.
 */
export function standingOrder(s: OrderSession): Standing[] {
  const { ledger, prViews } = s
  const order = ledger.prOrder
  if (!order) return []
  const own = ownOpenPrs(s)
  const tracked = trackedPrRefs(prViews, ledger)
  const holdOf = (ref: string): OrderHold | null => {
    const view = prViews.views[ref]
    if (order.dismissed.includes(ref) && !tracked.has(ref)) return 'dismissed'
    if (!view) return prViews.unread?.[ref] === undefined ? 'unread' : 'unreadable'
    if (!own.has(ref)) return 'elsewhere'

    return view.isDraft ? 'draft' : null
  }
  const standing = order.refs.filter(ref => !hasEnded(s, ref)).map(ref => ({ ref, hold: holdOf(ref) }))

  return standing.slice(0, standing.findLastIndex(({ hold }) => hold !== 'dismissed') + 1)
}

/** Why the merges of `refs` must not go as one message now, by the agent's order, or null when none comes before them. */
export function orderGap(s: OrderSession, refs: readonly string[]): string | null {
  const ranked = refs.filter(ref => s.ledger.prOrder?.refs.includes(ref))
  const first = standingOrder(s)
    .slice(0, ranked.length)
    .find(({ ref }, n) => ref !== ranked[n])
  if (!first) return null

  return `${capitalized(prName(first.ref, s.prViews.views[first.ref]?.number))} comes first in the merge order and has not merged.`
}
