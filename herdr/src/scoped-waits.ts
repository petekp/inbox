import { hasAskResponse, isResponse } from '../../core/domain/responses'
import { scopedFindingId } from '../../core/view/coordinator-page'
import type { RowWait } from '../../core/view/open-row'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedFindingRow, ScopedView } from '../../core/view/scoped-view'
import type { SessionKey, SummaryAsk, SummaryFinding } from '../../core/domain/session-tree'
import { askedNow } from './cached-session'
import { isUndelivered } from './out'
import type { RowSession } from './row-inputs'

/** What says whether the person responded to a row of `view`, and whether they collapsed it. */
type ScopedRows = {
  view: Pick<ScopedView, 'asks' | 'findings'>
  lookup: (key: SessionKey) => RowSession | undefined
  collapsedRows?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
}

/**
 * Whether a response to row `rowId` is still on its way from this look, or did not reach its session. `isRefused` is
 * whether its list shows a press on it that was refused, which an Open or a Copy can be too.
 */
function hasUnsavedResponse(rowId: string, session: RowSession | undefined, isRefused: boolean): boolean {
  if (session === undefined) return false
  const { outs, lines } = session.queue
  const line = lines[rowId]
  const isOut = outs.some(o => o.rowId === rowId && o.kind !== 'local' && isResponse(o.action))
  const isFailed = isRefused || (line !== undefined && isUndelivered(line))
  const hasResponded = session.askedAtResponse[rowId] !== undefined || line?.isEarlierReply === true

  return isOut || (isFailed && hasResponded)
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

/**
 * Whether the agent changed what row `rowId` asks since the person last responded to it here, and the page draws the
 * change: `drawn` is the version of the row it draws, which can be older than the last read.
 */
function isRewritten(rowId: string, drawn: string | null | undefined, session: RowSession | undefined): boolean {
  if (session === undefined) return false
  const before = session.askedAtResponse[rowId] ?? null
  const now = askedNow(session, rowId)
  const isDrawn = !drawn || drawn === session.view?.drawnVersions.rows[rowId]

  return isDrawn && before !== null && now !== null && now !== before
}

/**
 * Rows `ids` of a list of several sessions, which wait on the person, with what keeps each from opening by itself. A
 * response its session did not save counts until the page draws the row asking something else.
 */
export function scopedWaits(ids: readonly string[], o: ScopedRows): RowWait[] {
  const { view, lookup, collapsedRows, pressErrors } = o
  const responded = new Set(pressErrors?.keys())
  const note = (id: string, row: SummaryAsk | SummaryFinding, sessionKey: SessionKey, isSaved: boolean) => {
    const session = lookup(sessionKey)
    const isUnsaved = hasUnsavedResponse(row.id, session, pressErrors?.has(id) ?? false)
    if (isSaved || (isUnsaved && !isRewritten(row.id, row.rowVersion, session))) responded.add(id)
    else responded.delete(id)
  }
  for (const row of view.asks) note(scopedAskId(row), row.ask, row.sessionKey, hasAskResponse(row.ask))
  for (const row of view.findings)
    note(scopedFindingId(row), row.finding, row.sessionKey, row.finding.hasResponse === true)

  return ids.map(id => ({
    id,
    isWaiting: true,
    isCollapsed: collapsedRows?.has(id) ?? false,
    hasResponse: responded.has(id),
  }))
}
