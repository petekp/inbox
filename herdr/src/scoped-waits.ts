import { hasAskResponse, isResponse } from '../../core/domain/responses'
import { scopedFindingId } from '../../core/view/coordinator-page'
import type { RowWait } from '../../core/view/open-row'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedFindingRow, ScopedView } from '../../core/view/scoped-view'
import { askedIn } from '../../core/view/ui-controller-sent-reply'
import type { SessionKey } from '../../core/domain/session-tree'
import { isUndelivered } from './out'
import type { RowSession } from './row-inputs'

/** What says whether the person responded to a row of `view`, and whether they collapsed it. */
type ScopedRows = {
  view: Pick<ScopedView, 'asks' | 'findings'>
  lookup: (key: SessionKey) => RowSession | undefined
  collapsedRows?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
}

/** Whether a response to row `rowId` is still on its way from this look, or did not reach its session. */
function hasUnsavedResponse(rowId: string, session: RowSession | undefined): boolean {
  if (session === undefined) return false
  const { outs, lines } = session.queue
  const line = lines[rowId]

  return (line !== undefined && isUndelivered(line)) || outs.some(o => o.rowId === rowId && isResponse(o.action))
}

/**
 * Whether the last message from a row was not sent, or may not have been: this look's queue says so, or the row's own
 * session, whose line on it then reads as an error.
 */
export function isScopedUnsent({ view, lookup, pressErrors }: ScopedRows): (id: string) => boolean {
  const isUnsent = (row: ScopedAskRow | ScopedFindingRow) => {
    const { id, feedback } = 'ask' in row ? row.ask : row.finding
    const line = lookup(row.sessionKey)?.queue.lines[id]

    return line !== undefined ? isUndelivered(line) : feedback?.tone === 'error'
  }
  const unsent = new Set([
    ...view.asks.filter(isUnsent).map(scopedAskId),
    ...view.findings.filter(isUnsent).map(scopedFindingId),
    ...(pressErrors?.keys() ?? []),
  ])

  return id => unsent.has(id)
}

/** Whether the agent changed what row `rowId` asks since the person last pressed it here. */
function isRewritten(rowId: string, session: RowSession | undefined): boolean {
  const before = session?.askedAtPress[rowId]
  const now = session?.view ? askedIn(session.view, rowId) : undefined

  return before !== undefined && now !== undefined && now !== before
}

/**
 * Rows `ids` of a list of several sessions, which wait on the person, with what keeps each from opening by itself. A
 * response its session did not save counts until the agent changes what the row asks.
 */
export function scopedWaits(ids: readonly string[], o: ScopedRows): RowWait[] {
  const { view, lookup, collapsedRows, pressErrors } = o
  const responded = new Set(pressErrors?.keys())
  const note = (id: string, rowId: string, sessionKey: SessionKey, isSaved: boolean) => {
    const session = lookup(sessionKey)
    const isUnsaved = responded.has(id) || hasUnsavedResponse(rowId, session)
    if (isSaved || (isUnsaved && !isRewritten(rowId, session))) responded.add(id)
    else responded.delete(id)
  }
  for (const row of view.asks) note(scopedAskId(row), row.ask.id, row.sessionKey, hasAskResponse(row.ask))
  for (const row of view.findings)
    note(scopedFindingId(row), row.finding.id, row.sessionKey, row.finding.hasResponse === true)

  return ids.map(id => ({
    id,
    isWaiting: true,
    isCollapsed: collapsedRows?.has(id) ?? false,
    hasResponse: responded.has(id),
  }))
}
