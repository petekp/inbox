import { keepsShownOrder, type ShownOrder } from '../../core/view/scoped-cards'
import { LEFT_MS } from './project-list'

type Tab = 'asks' | 'findings'

/** What a device showed on a page of several sessions since it came there. */
export type PageVisit = { pageId: string; orders: Map<Tab, ShownOrder>; at: number }

const visits = new Map<string, PageVisit>()

/** The visit of device `viewer` to page `id`: the one under way, or a new one when it was on another page or had left. */
export function visitTo({ id, viewer }: { id: string; viewer: string }, now: number): PageVisit {
  for (const [key, { at }] of visits) if (now - at > LEFT_MS) visits.delete(key)
  const last = visits.get(viewer)
  const visit = last?.pageId === id ? last : { pageId: id, orders: new Map(), at: now }
  visit.at = now
  if (viewer !== '') visits.set(viewer, visit)

  return visit
}

/**
 * `groups` in the order `visit` showed them, each with its rows in theirs, as `keepsShownOrder` says. The groups of
 * what holds a session up stay first. `kindOf` ranks the kinds of row that a group lists one after the other.
 */
export function inVisitOrder<R, G extends { id: string; urgent?: boolean; rows: R[] }>(
  { orders }: PageVisit,
  tab: Tab,
  groups: readonly G[],
  { idOf, kindOf, unreadSessions }: { idOf: (row: R) => string; kindOf: (row: R) => number; unreadSessions: number },
): G[] {
  const { orderWith, inShownOrder } = keepsShownOrder(orders.get(tab) ?? [], { unreadSessions })
  const placeOf = (g: G) => `group ${g.id}`
  const held = inShownOrder(
    groups.filter(g => !g.urgent),
    placeOf,
  ).map(g => ({ ...g, rows: inShownOrder(g.rows, idOf).sort((a, b) => kindOf(a) - kindOf(b)) }))
  orders.set(tab, orderWith(held.flatMap(g => [placeOf(g), ...g.rows.map(idOf)])))

  return [...groups.filter(g => g.urgent), ...held]
}
