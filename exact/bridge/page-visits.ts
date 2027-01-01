import type { SessionKey } from '../../core/domain/session-tree'
import { keepsShownOrder, type ShownOrder } from '../../core/view/scoped-cards'
import { withReportedInput, type ListInput } from '../../core/view/timing'

type Tab = 'asks' | 'findings'

/**
 * What a device showed on a page since it came there at `since`. `at` is its last read. `touchedAt` is when the person
 * last used the page or had a reply open there, as far as the helper hears of it, or when the visit began. `listInput` is
 * their input on its list, or null before any. `settledIn` has the sessions with a settled row in its place on the page, and
 * `urgentIds` the asks that the page listed as holding a session up.
 */
export type PageVisit = {
  pageId: string
  orders: Map<Tab, ShownOrder>
  settledIn: ReadonlySet<SessionKey>
  urgentIds: ReadonlySet<string>
  since: number
  at: number
  touchedAt: number
  folds: string | undefined
  listInput: ListInput | null
}

/** A device that has not read its page for this long has left it, so its next read starts afresh. */
export const LEFT_MS = 60_000

/** A page left on screen reads on, so a visit without a touch for this long gives way to a new one. */
const UNTOUCHED_MS = 600_000

const visits = new Map<string, PageVisit>()

/**
 * The visit of device `viewer` to page `id`: the one under way, or a new one when it was on another page, had left or
 * was not touched for long. `folds` is what the person has folded and opened there, when the read gives it.
 */
export function visitTo({ id, viewer, folds }: { id: string; viewer: string; folds?: string }, now: number): PageVisit {
  const last = visits.get(viewer)
  const isTouched = last?.folds !== undefined && folds !== undefined && last.folds !== folds
  if (last && isTouched) last.touchedAt = now
  for (const [key, { at, touchedAt }] of visits)
    if (now - at > LEFT_MS || now - touchedAt > UNTOUCHED_MS) visits.delete(key)
  const kept = visits.get(viewer)
  const isSamePage = kept?.pageId === id
  const visit: PageVisit = isSamePage
    ? kept
    : {
        ...{ pageId: id, orders: new Map(), settledIn: new Set(), urgentIds: new Set() },
        ...{ since: now, at: now, touchedAt: now, folds, listInput: null },
      }
  visit.at = now
  visit.folds = folds ?? visit.folds
  if (viewer !== '') visits.set(viewer, visit)

  return visit
}

/** Notes that the person at device `viewer` uses the list of page `id`, or only has a reply open or unsent there. */
export function usedBy(
  { id, viewer, isListActive }: { id: string; viewer: string; isListActive: boolean },
  now: number,
): void {
  const visit = visits.get(viewer)
  if (visit?.pageId !== id) return
  visit.touchedAt = now
  if (isListActive) visit.listInput = withReportedInput(visit.listInput, now)
}

/** The visit of device `viewer` to page `id`, or null when it is not there. */
export function visitOn({ id, viewer }: { id: string; viewer: string }): PageVisit | null {
  const visit = visits.get(viewer)

  return visit?.pageId === id ? visit : null
}

/** What the person last did on the list of page `id`, for each device there that they used it on. */
export const listInputsOn = (id: string): ListInput[] =>
  [...visits.values()].flatMap(({ pageId, listInput }) => (pageId === id && listInput !== null ? [listInput] : []))

/** Notes a press on page `id`. It may not say which device made it, so it counts for each one there. */
export function pressedOn(id: string, now: number): void {
  for (const visit of visits.values()) if (visit.pageId === id) visit.touchedAt = now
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
