import type { Scope, SessionKey } from '../../core/domain/session-tree'
import { latestUndo } from '../../core/view/action-plan'
import { scopedFindingId } from '../../core/view/coordinator-page'
import { askKindRank, findingKindRank, groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import { scopedAskId } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import type { ScopedAskRow, ScopedFindingRow, ScopedView } from '../../core/view/scoped-view'
import type { Result } from '../app.contract'
import type { NamedSessions } from './go-there'
import { inVisitOrder, type PageVisit } from './page-visits'
import { isResumeResultDue, resumeAllGroupFields, stopFeedbackOf, withResumesOut } from './resume-all'
import { NO_GROUP_MARK } from './row-view'
import type { OwnRow, ScopedRow } from './scoped-actions'
import { drawnAskRow, drawnFindingRow } from './scoped-settled'
import type { ScopedActionTarget } from './scoped-targets'

/** What a page of several sessions reads of each row's own session. */
export type ScopedRowsInput = {
  scopeId: string
  localHost?: string | null
  expectedDigestOf?: (key: SessionKey, rowId: string) => string | undefined
  ownRowOf?: (key: SessionKey, rowId: string) => OwnRow | undefined
  /** The device's visit to the page. Without one, the rows are sorted afresh. */
  visit?: PageVisit
}

type Group = Result<'loadInbox'>['askGroups'][number]

const isOpen = (row: ScopedRow) => row.state !== 'settled'

/** The rows that wait on the person, without those a press settled. */
export const openRows = (rows: readonly ScopedRow[]): ScopedRow[] => rows.filter(isOpen)

function makeScopedRowGroup(
  id: string,
  title: string,
  rows: ScopedRow[],
  heading: { actions: ScopedRow['actions']; result: { text: string; color: string }[] } = { actions: [], result: [] },
) {
  const isCountInHeading = heading.actions.length > 0 || heading.result.length > 0
  return {
    id,
    title,
    ...NO_GROUP_MARK,
    count: isCountInHeading ? 0 : openRows(rows).length,
    empty: '',
    rows,
    ...heading,
  }
}

/** Marks the row that a press settled last among `settled` and that still offers its Undo, which the key for Undo presses. */
function markLatestUndo<R extends ScopedAskRow | ScopedFindingRow>(
  groups: readonly Group[],
  settled: readonly R[],
  idOf: (row: R) => string,
): void {
  const last = latestUndo(
    settled.flatMap(r => (r.settled?.state.canUndo ? [{ id: idOf(r), at: r.settled.state.at }] : [])),
  )
  for (const { rows } of groups) for (const row of rows) row.latestUndo = row.id === last?.id
}

/** The groups of the page's Asks and Finds, each row with its buttons. A settled row keeps the place it had. */
export function scopedRowGroups(
  scoped: ScopedView,
  {
    input,
    scope,
    actions,
    now,
    sessions,
    points,
    isReadOnly,
    isLive,
  }: {
    input: ScopedRowsInput
    scope: Scope
    actions: Map<string, ScopedActionTarget>
    now: number
    sessions: NamedSessions
    points: Result<'loadInbox'>['points']
    isReadOnly: (key: SessionKey) => boolean
    isLive: (key: SessionKey) => boolean
  },
): { askGroups: Group[]; findingGroups: Group[] } {
  const { idOf } = sessions
  const { visit } = input
  const { unreadSessions } = scoped
  const wasUrgent = visit?.urgentIds ?? new Set()
  const settledAsks = scoped.settled.asks.map(r => (wasUrgent.has(scopedAskId(r)) ? { ...r, tier: 1 as const } : r))
  const listInput = visit?.listInput ?? null
  const isResultDue = isResumeResultDue(input.scopeId, now, listInput)
  const sortedAsks = groupScopedAsks([...scoped.asks, ...settledAsks], scope, isResultDue)
  const askOrder = { idOf: scopedAskId, kindOf: (r: ScopedAskRow) => askKindRank(r.ask.kind), unreadSessions }
  const groupedAsks = visit ? inVisitOrder(visit, 'asks', sortedAsks, askOrder) : sortedAsks
  const urgentRows = groupedAsks.filter(g => g.urgent).flatMap(g => g.rows)
  if (visit) visit.urgentIds = new Set(urgentRows.map(scopedAskId))
  const askGroups = groupedAsks.map(group => {
    const rows = group.rows.map(row => {
      const shown = drawnAskRow(row, idOf(row.sessionKey), actions, now, {
        scopeId: input.scopeId,
        readOnly: isReadOnly(row.sessionKey),
        expectedDigest: input.expectedDigestOf?.(row.sessionKey, row.ask.id),
        own: input.ownRowOf?.(row.sessionKey, row.ask.id),
        sessions,
        points,
        group,
        localHost: input.localHost,
      })
      if (row.ask.kind !== 'stop') return shown
      const out = (buttons: typeof shown.actions) =>
        withResumesOut(input.scopeId, group.rows, row, buttons, actions, now, isLive)
      return {
        ...shown,
        actions: out(shown.actions),
        shownActions: out(shown.shownActions),
        allActions: out(shown.allActions),
        ...stopFeedbackOf(input.scopeId, row),
      }
    })
    const heading =
      group.id === API_ERROR_STOPS.id
        ? resumeAllGroupFields(input.scopeId, group.rows, actions, now, isLive, listInput)
        : undefined
    return makeScopedRowGroup(group.id, group.title, rows, heading)
  })

  const sortedFindings = groupScopedFindings([...scoped.findings, ...scoped.settled.findings], scope)
  const findingOrder = {
    idOf: scopedFindingId,
    kindOf: (r: ScopedFindingRow) => findingKindRank(r.finding.kind),
    unreadSessions,
  }
  const groupedFindings = visit ? inVisitOrder(visit, 'findings', sortedFindings, findingOrder) : sortedFindings
  const findingGroups = groupedFindings.map(group =>
    makeScopedRowGroup(
      group.id,
      group.title,
      group.rows.map(f =>
        drawnFindingRow(f, idOf(f.sessionKey), actions, now, {
          scopeId: input.scopeId,
          readOnly: isReadOnly(f.sessionKey),
          expectedDigest: input.expectedDigestOf?.(f.sessionKey, f.finding.id),
          own: input.ownRowOf?.(f.sessionKey, f.finding.id),
          group,
          localHost: input.localHost,
        }),
      ),
    ),
  )
  markLatestUndo(askGroups, scoped.settled.asks, scopedAskId)
  markLatestUndo(findingGroups, scoped.settled.findings, scopedFindingId)

  return { askGroups, findingGroups }
}
