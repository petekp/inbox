import { createHash } from 'node:crypto'
import type { Scope, SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { buildSessionTree, sessionDisplayName } from '../../core/domain/session-tree'
import { groupEmptyText } from '../../core/view/banners'
import { ROW_COPY } from '../../core/view/rows'
import {
  buildScopedView,
  groupScopedAsks,
  groupScopedFindings,
  scopedNodeTitle,
  type DegradedSource,
  type ScopedView,
} from '../../core/view/scoped-view'
import { scopedStatusRows } from '../../core/view/scoped-status'
import { emptyTab } from '../../core/view/empty-tab'
import type { SessionView } from '../../core/view/session-view'
import { tabBadge } from '../../core/view/tabs'
import type { Result } from '../app.contract'
import { fleetScopeId, SCOPE_ALL_ID } from '../view-limits'
import { renderVersion } from './render-version'
import { toneColor } from './row-view'
import {
  ancestorRailsOf,
  askRowToInboxRow,
  findingRowToInboxRow,
  linkRowNeighbors,
  makeStatusLine,
  projectScopedPrs,
  type ScopedActionTarget,
  type ScopedRow,
} from './scoped-actions'

export { registerScopedActions, resolveScopedAction } from './scoped-actions'

type Inbox = Result<'loadInbox'>
type DirectoryEntry = Result<'loadSessions'>['entries'][number]
type StatusLine = Inbox['statusRows'][number]

const SCOPE_FLEET_RE = /^scope:fleet:([a-f0-9]{64})$/

function emptyScopedSession(scoped: ScopedView): SessionView {
  return {
    sync: { ledger: scoped.canSayNothingNeeded ? { is: 'current' } : { is: 'unavailable' } },
    statusPage: { isEmpty: scoped.status.nodes.length === 0, suggestedGoal: null },
    prs: { gh: { isMissing: false, isSignedOut: false, failed: null }, refresh: null },
  } as unknown as SessionView
}

function makeScopedRowGroup(
  id: string,
  title: string,
  mark: string,
  tone: 'needsYou' | 'findings',
  rows: ScopedRow[],
  empty = '',
) {
  return {
    id,
    title,
    mark,
    tone,
    color: toneColor(tone),
    count: rows.length,
    empty,
    rows,
    closed: [],
    closedAll: [],
    closedLabel: '',
    earlierLabel: '',
  }
}

function projectStatusRows(
  scoped: ScopedView,
  quietOpen: boolean,
  asks: ReadonlyMap<string, ScopedRow>,
  idOf: (key: SessionKey) => string,
  localHost?: string | null,
): StatusLine[] {
  return scopedStatusRows(scoped, quietOpen).map(row => {
    if (row.kind === 'quiet') {
      return makeStatusLine('scoped-quiet', `Quiet · ${row.count}`, {
        kind: 'done-fold',
        foldOpen: row.open,
        foldCount: row.count,
        actions: [
          {
            key: '',
            collapse: '',
            action: 'toggle-fold',
            target: 'scoped-quiet',
            label: row.open ? 'Hide' : 'Show',
            text: '',
            emphasis: 'quiet',
            disabled: false,
          },
        ],
      })
    }

    const branch = row.branch ?? ''
    const jointBeside = ancestorRailsOf(row.ancestorHasMore)
    if (row.kind === 'ask') {
      const ask = asks.get(row.askRow.key)
      if (!ask) throw new Error(`Missing Asks row for ${row.askRow.key}`)
      return makeStatusLine(`scoped-status-ask ${row.askRow.key}`, ask.title, {
        kind: 'ask',
        seen: [],
        depth: row.depth,
        mark: ask.mark,
        color: toneColor('needsYou'),
        level: 'plain',
        branch,
        jointBeside,
        jointArm: '',
        ask: ask.id,
        actions: [
          {
            key: '',
            collapse: '',
            action: 'toggle-ask',
            target: ask.id,
            label: '',
            text: '',
            emphasis: 'quiet',
            disabled: false,
          },
        ],
      })
    }
    if (row.kind === 'delegate') {
      const { delegate } = row
      const tone = delegate.status === 'blocked' ? 'needsYou' : delegate.status === 'working' ? 'working' : 'done'
      return makeStatusLine(row.id, delegate.name, {
        kind: 'child',
        seen: [],
        depth: row.depth,
        mark: delegate.status === 'working' ? '●' : delegate.status === 'blocked' ? '!' : '✓',
        color: toneColor(tone),
        isMutedName: true,
        level: 'muted',
        detail: delegate.summary ?? '',
        running: delegate.status === 'working',
        branch,
        jointBeside,
        jointArm: '',
      })
    }

    const { node } = row
    const tone =
      node.state === 'stopped' || node.state === 'unreachable' || node.asks.length > 0 || node.state === 'waiting'
        ? 'needsYou'
        : node.state === 'running'
          ? 'working'
          : null
    const mark =
      node.state === 'stopped' || node.state === 'unreachable'
        ? '!'
        : node.asks.length > 0 || node.state === 'waiting'
          ? '?'
          : node.state === 'running'
            ? '●'
            : '○'
    const detail = node.orphanedUnder
      ? `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`
      : (node.goal ?? node.head?.title ?? '')
    const sessionTarget = idOf(node.sessionKey)
    return makeStatusLine(row.id, scopedNodeTitle(node, scoped.scope, localHost), {
      kind: 'milestone',
      seen: [],
      depth: node.depth,
      mark,
      color: toneColor(tone),
      bold: node.role === 'coordinator' || node.depth === 0,
      level: node.state === 'ended' ? 'faint' : 'plain',
      detail,
      stall: node.state === 'unreachable' ? 'unreachable' : '',
      running: node.state === 'running',
      branch,
      jointBeside,
      hasChildren: row.childCount > 0,
      foldCount: row.childCount,
      foldOpen: true,
      actions: sessionTarget
        ? [
            {
              key: '',
              collapse: '',
              action: 'select-session',
              target: sessionTarget,
              label: 'Open',
              text: '',
              emphasis: 'quiet',
              disabled: false,
            },
          ]
        : [],
    })
  })
}

/**
 * Prepends `All sessions` and active fleet entries ahead of session entries
 * without altering any session entry identity fields.
 */
export function buildScopeEntries(
  combined: readonly DirectoryEntry[],
  coordinatorRoots: readonly {
    catalogId: string
    name: string
    asks: number
    state: DirectoryEntry['state']
    attention: string
  }[],
): DirectoryEntry[] {
  if (combined.length === 0) return []
  const live = combined.filter(e => e.state !== 'ended')
  const countSource = live.length > 0 ? live : combined
  const totalAsks = countSource.reduce((sum, e) => sum + e.asks, 0)
  const anyWaiting = countSource.some(e => e.state === 'waiting') || totalAsks > 0
  const anyWorking = countSource.some(e => e.state === 'working')
  const allEntry: DirectoryEntry = {
    id: SCOPE_ALL_ID,
    session: SCOPE_ALL_ID,
    name: 'All sessions',
    project: '',
    location: '',
    host: 'scope',
    agent: live.length > 0 ? `${live.length} active` : `${combined.length} sessions`,
    state: anyWaiting ? 'waiting' : anyWorking ? 'working' : 'active',
    reason: '',
    asks: totalAsks,
    attention: totalAsks > 0 ? `Asks ${totalAsks}` : '',
    fresh: true,
    readOnly: false,
    duplicate: false,
  }
  const fleetEntries: DirectoryEntry[] = coordinatorRoots.map(root => ({
    id: fleetScopeId(root.catalogId),
    session: fleetScopeId(root.catalogId),
    name: sessionDisplayName(root.name),
    project: '',
    location: '',
    host: 'fleet',
    agent: 'Fleet',
    state: root.state,
    reason: '',
    asks: root.asks,
    attention: root.attention,
    fresh: true,
    readOnly: false,
    duplicate: false,
  }))
  return [allEntry, ...fleetEntries]
}

/**
 * Pure projection from `buildScopedView` into an Exact `Result<'loadInbox'>` snapshot
 * plus an action-routing table mapping 64-hex keys to owning sessions.
 */
export function projectScopedSnapshot(input: {
  scopeId: string
  summaries: readonly SessionSummary[]
  degraded?: readonly DegradedSource[]
  rootKey?: SessionKey | null
  folds?: readonly string[]
  localHost?: string | null
  mode?: 'mobile' | 'desktop'
  now?: number
  idOfSessionKey?: (key: SessionKey) => string
  isReadOnlySession?: (summary: SessionSummary) => boolean
  expectedDigestOf?: (key: SessionKey, rowId: string) => string | undefined
}): { view: Inbox; actions: Map<string, ScopedActionTarget> } {
  const now = input.now ?? Date.now()
  const idOf = input.idOfSessionKey ?? ((k: SessionKey) => createHash('sha256').update(k).digest('hex'))
  const readOnlyKeys = new Set(
    input.summaries.filter(s => input.isReadOnlySession?.(s) ?? false).map(s => s.sessionKey),
  )
  const isReadOnly = (k: SessionKey) => readOnlyKeys.has(k)
  const tree = buildSessionTree(input.summaries)

  let scope: Scope = { kind: 'all' }
  let scopeName = 'All sessions'
  const fleetMatch = SCOPE_FLEET_RE.exec(input.scopeId)
  if (fleetMatch) {
    const matchedRoot =
      input.rootKey ??
      tree.roots.find(r => idOf(r.summary.sessionKey) === fleetMatch[1])?.summary.sessionKey ??
      input.summaries.find(s => idOf(s.sessionKey) === fleetMatch[1])?.sessionKey ??
      fleetMatch[1]!
    const rootSummary = tree.byKey.get(matchedRoot)?.summary
    scope = { kind: 'fleet', rootKey: matchedRoot }
    scopeName = rootSummary ? sessionDisplayName(rootSummary.name) : 'Fleet'
  } else if (input.scopeId !== SCOPE_ALL_ID) {
    const single =
      tree.byKey.get(input.scopeId)?.summary ?? input.summaries.find(s => idOf(s.sessionKey) === input.scopeId)
    if (single) {
      scope = { kind: 'session', sessionKey: single.sessionKey }
      scopeName = sessionDisplayName(single.name)
    }
  }

  const scoped = buildScopedView({
    summaries: input.summaries,
    scope,
    degradedSources: input.degraded ?? [],
    mode: input.mode ?? 'desktop',
  })

  const actions = new Map<string, ScopedActionTarget>()
  const asksByKey = new Map<string, ScopedRow>()
  const groupedAsks = groupScopedAsks(scoped.asks, scope)
  const askGroups =
    groupedAsks.length > 0
      ? groupedAsks.map(group =>
          makeScopedRowGroup(
            group.id,
            group.title,
            group.urgent ? '!' : '?',
            'needsYou',
            group.rows.map(row => {
              const ask = askRowToInboxRow(row, idOf(row.sessionKey), actions, now, {
                scopeId: input.scopeId,
                readOnly: isReadOnly(row.sessionKey),
                expectedDigest: input.expectedDigestOf?.(row.sessionKey, row.ask.id),
                groupTitle: group.title,
                urgent: group.urgent,
                localHost: input.localHost,
              })
              asksByKey.set(row.key, ask)
              return ask
            }),
          ),
        )
      : [makeScopedRowGroup('questions', 'Asks', '?', 'needsYou', [], groupEmptyText('Questions'))]
  const asks: ScopedRow[] = askGroups.flatMap(g => g.rows)
  linkRowNeighbors(asks)

  const groupedFindings = groupScopedFindings(scoped.findings, scope)
  const findingGroups =
    groupedFindings.length > 0
      ? groupedFindings.map(group =>
          makeScopedRowGroup(
            group.id,
            group.title,
            '◆',
            'findings',
            group.rows.map(f =>
              findingRowToInboxRow(f, idOf(f.sessionKey), actions, {
                scopeId: input.scopeId,
                readOnly: isReadOnly(f.sessionKey),
                expectedDigest: input.expectedDigestOf?.(f.sessionKey, f.finding.id),
                groupTitle: group.title,
                localHost: input.localHost,
              }),
            ),
          ),
        )
      : [makeScopedRowGroup('findings', 'Findings', '◆', 'findings', [], groupEmptyText('Findings'))]
  const findings: ScopedRow[] = findingGroups.flatMap(g => g.rows)
  linkRowNeighbors(findings)

  const quietOpen = input.folds?.includes('scoped-quiet') ?? false
  const statusRows = projectStatusRows(scoped, quietOpen, asksByKey, idOf, input.localHost)
  const prLines = projectScopedPrs(scoped, idOf, actions, {
    scopeId: input.scopeId,
    isReadOnly,
    expectedDigestOf: input.expectedDigestOf,
  })

  const degradedHosts = scoped.degradedSources.map(d => d.host).join(', ')
  const banners: Inbox['banners'] =
    scoped.degradedSources.length > 0
      ? [
          {
            id: 'scoped-degraded',
            title: `Can't reach ${degradedHosts}.`,
            body: 'Showing the last published state for unreachable sessions. Nothing else is marked clear until they answer.',
            tone: 'warning',
            key: '',
            label: '',
            disabled: false,
          },
        ]
      : []

  const tabCounts = { needsYou: asks.length, findings: findings.length, prs: prLines.length }
  const emptySource = emptyScopedSession(scoped)
  const asksEmpty = emptyTab(emptySource, { tab: 'needsYou', agent: 'Agents', drawn: asks.length, hasBlocker: false })
  const findsEmpty = emptyTab(emptySource, {
    tab: 'findings',
    agent: 'Agents',
    drawn: findings.length,
    hasBlocker: false,
  })
  const prsEmpty = emptyTab(emptySource, { tab: 'prs', place: 'scope', drawn: prLines.length, isFetchingPrs: false })
  const base: Omit<Inbox, 'key'> = {
    rowVersion: renderVersion({ asks, findings }),
    foldVersion: 'scoped-0',
    prVersion: renderVersion(prLines),
    sendLabel: ROW_COPY.send,
    discardLabel: ROW_COPY.discard,
    collapseInput: { ids: [], entries: [] },
    collapsed: [],
    collapses: [],
    connectionState:
      scoped.degradedSources.length > 0 ? 'disconnected' : scoped.counts.running > 0 ? 'working' : 'active',
    readOnly: false,
    session: input.scopeId,
    name: scopeName,
    connected: true,
    updatedAt: now,
    serverNow: now,
    running: scoped.counts.running > 0,
    failure: '',
    fresh: scoped.degradedSources.length === 0,
    statusError: scoped.degradedSources.length > 0 ? `Can't reach ${degradedHosts}.` : '',
    asks,
    findings,
    askGroups,
    findingGroups,
    asksEmptyTitle: asksEmpty?.title ?? '',
    asksEmptyHint:
      asksEmpty?.hint ??
      (scoped.counts.running > 0 ? `${scoped.counts.running} running` : 'All sessions in this scope are clear.'),
    findsEmptyTitle: findsEmpty?.title ?? '',
    findsEmptyHint:
      findsEmpty?.hint ?? (scoped.counts.sessions > 0 ? 'Observations across active sessions appear here.' : ''),
    prLines,
    prNotice: '',
    prEmptyTitle: prsEmpty?.title ?? '',
    prEmptyHint: prsEmpty?.hint ?? '',
    asksBadge: tabBadge('needsYou', tabCounts) ?? '',
    findsBadge: tabBadge('findings', tabCounts) ?? '',
    prsBadge: tabBadge('prs', tabCounts) ?? '',
    foldPlans: [],
    statusGoalHint: '',
    statusGoalKey: '',
    statusSubmitLabel: '',
    statusLabel: scopeName,
    statusMark: scoped.counts.asks > 0 ? '?' : scoped.counts.running > 0 ? '●' : '○',
    statusMarkColor: toneColor(scoped.counts.asks > 0 ? 'needsYou' : scoped.counts.running > 0 ? 'working' : null),
    statusHasGoal: true,
    statusIsMet: scoped.counts.asks === 0 && scoped.counts.running === 0 && scoped.canSayNothingNeeded,
    statusTitle: scopeName,
    statusDetail: `${scoped.counts.sessions} sessions · ${scoped.counts.running} running · ${scoped.counts.asks} waiting`,
    statusNotes: [],
    statusOffer: '',
    statusHeadingActions: [],
    statusOfferActions: [],
    statusActions: [],
    statusRows,
    statusVersion: renderVersion(statusRows),
    questionCount: asks.length,
    taskCount: 0,
    banners,
  }

  return { view: { ...base, key: input.scopeId } as Inbox, actions }
}
