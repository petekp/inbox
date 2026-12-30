import { hasAskResponse, isResponse } from '../../core/domain/responses'
import { scopedFindingId } from '../../core/view/coordinator-page'
import type { RowWait } from '../../core/view/open-row'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedView } from '../../core/view/scoped-view'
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

/** Rows `ids` of a list of several sessions, which wait on the person, with what keeps each from opening by itself. */
export function scopedWaits(ids: readonly string[], o: ScopedRows): RowWait[] {
  const { view, lookup, collapsedRows, pressErrors } = o
  const responded = new Set([
    ...view.asks
      .filter(row => hasAskResponse(row.ask) || hasUnsavedResponse(row.ask.id, lookup(row.sessionKey)))
      .map(scopedAskId),
    ...view.findings
      .filter(row => row.finding.hasResponse || hasUnsavedResponse(row.finding.id, lookup(row.sessionKey)))
      .map(scopedFindingId),
    ...(pressErrors?.keys() ?? []),
  ])

  return ids.map(id => ({
    id,
    isWaiting: true,
    isCollapsed: collapsedRows?.has(id) ?? false,
    hasResponse: responded.has(id),
  }))
}
