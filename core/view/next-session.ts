import { sessionDisplayName, type SessionKey } from '../domain/session-tree'
import type { Ledger } from '../../types'
import type { NextTab } from './empty-tab'
import { blockedAgentsOf, everyUnder, isOpenRow, type CardRow } from './scoped-cards'
import { scopedAskId } from './scoped-plan'
import { isPutAway, type PutAway } from './next-put-away'
import type { ScopedFindingRow, ScopedStatusNode, ScopedView } from './scoped-view'

/** The next row the last draw showed. While the person uses it, it stays also when its session can't be read or reached. */
export type KeptNext = { id: string; isInUse: boolean }

/** The one row of another session that an empty tab leads with, by the id its block has. */
export type NextRow = (CardRow | { is: 'finding'; id: string; row: ScopedFindingRow }) & {
  sessionKey: SessionKey
  sessionName: string
}

/** What the sessions a page does not list have for one of its tabs. */
type Elsewhere = {
  next: NextRow | null
  /** Whether every session was read and none of them, the page's own included, has a row that waits. */
  isNothingAnywhere: boolean
  /** How many sessions work now, the page's own included. */
  working: number
  unread: number
  /** The ids in `putAway` whose session was read and no longer has the row. */
  gone: readonly string[]
}

/** A session with an open issue comes before one with only opportunities, then the one with the oldest finding of that kind. */
const byNeed = (a: ScopedFindingRow, b: ScopedFindingRow): number =>
  Number(b.finding.kind === 'issue') - Number(a.finding.kind === 'issue') ||
  a.finding.at - b.finding.at ||
  a.sessionKey.localeCompare(b.sessionKey)

function rowsOf(view: ScopedView, tab: NextTab): NextRow[] {
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const from = (sessionKey: SessionKey) => ({
    sessionKey,
    sessionName: sessionDisplayName(nodes.get(sessionKey)?.sessionName),
  })
  if (tab === 'findings')
    return [...view.findings.toSorted(byNeed), ...view.settled.findings].map(row => ({
      is: 'finding',
      id: `scoped:${row.key}`,
      row,
      ...from(row.sessionKey),
    }))
  const agents = blockedAgentsOf(nodes, view.terminals)

  return [
    ...view.asks.map(row => ({ is: 'ask' as const, id: scopedAskId(row), row, ...from(row.sessionKey) })),
    ...agents.map(agent => ({ is: 'agent' as const, id: agent.id, agent, ...from(agent.opens) })),
    ...view.settled.asks.map(row => ({ is: 'ask' as const, id: scopedAskId(row), row, ...from(row.sessionKey) })),
  ]
}

/** Whether `row` waits on the person, rather than keeping its place after a press settled it. */
export const isNextOpen = (row: NextRow): boolean => (row.is === 'finding' ? !row.row.settled : isOpenRow(row))

/**
 * What the sessions of `view`, which holds every session, have for `tab` of session `pageKey`'s page. The page lists
 * its own session and those under it. Asks come in All's order, then the agents that wait in their own terminal. The
 * row `kept` stays the next one while it is there, so the row does not change under the person. A row in `putAway` is
 * not the next one until it asks something else.
 */
export function elsewhereOf(
  view: ScopedView,
  pageKey: SessionKey,
  tab: NextTab,
  kept: KeptNext | null,
  putAway: readonly PutAway[],
): Elsewhere {
  const nodes = view.status.nodes.flatMap(everyUnder)
  const page = nodes.find(n => n.sessionKey === pageKey)
  const onPage = new Set([pageKey, ...(page ? everyUnder(page).map(n => n.sessionKey) : [])])
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const unreachable = new Set(nodes.filter(n => n.state === 'unreachable').map(n => n.sessionKey))
  const rows = rowsOf(view, tab)
  const canBeNext = ({ id, sessionKey }: NextRow): boolean => {
    const isReadNow = !unreadable.has(sessionKey) && !unreachable.has(sessionKey)
    return !onPage.has(sessionKey) && (isReadNow || (kept?.isInUse === true && id === kept.id))
  }
  const others = rows.filter(canBeNext)
  const offered = others.filter(row => !isPutAway(row, putAway))
  const next = offered.find(row => row.id === kept?.id) ?? offered.find(isNextOpen) ?? null
  const everyId = new Set((['needsYou', 'findings'] as const).flatMap(t => rowsOf(view, t)).map(r => r.id))
  const isRead = ({ sessionKey, state, isUnread }: ScopedStatusNode) =>
    !isUnread && state !== 'ended' && !unreachable.has(sessionKey) && !unreadable.has(sessionKey)
  const readKeys = new Set(nodes.filter(isRead).map(n => n.sessionKey))
  const isGone = ({ id, sessionKey }: PutAway) => readKeys.has(sessionKey) && !everyId.has(id)
  const isEveryRead = view.unreadSessions === 0 && unreadable.size === 0 && unreachable.size === 0

  return {
    next,
    isNothingAnywhere: next === null && isEveryRead && !rows.some(isNextOpen),
    working: nodes.filter(n => n.isWorking).length,
    unread: view.unreadSessions,
    gone: putAway.filter(isGone).map(p => p.id),
  }
}

/** Whether a session has ever had a row for `tab`, from what it still holds and what closed. */
export const hasHadRows = (
  { items, closed, findings, closedFindings }: Pick<Ledger, 'items' | 'closed' | 'findings' | 'closedFindings'>,
  tab: NextTab,
): boolean => (tab === 'needsYou' ? items.length + closed.length > 0 : findings.length + closedFindings.length > 0)
