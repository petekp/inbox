import { askKindRank, findingKindRank, groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import { createHash } from 'node:crypto'
import type { Scope, SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { buildSessionTree, sessionDisplayName } from '../../core/domain/session-tree'
import { plural } from '../../core/domain/text'
import { plainInline } from '../../core/domain/inline'
import type { BannerView } from '../../core/view/banners'
import { scopedNotTakingPressesBanners } from '../../core/view/press-reading'
import { ITEM_GAP_PT } from '../../core/view/layout'
import { ROW_COPY } from '../../core/view/rows'
import type { SameFindings } from '../../core/view/same-findings'
import {
  buildScopedView,
  scopedNodeTitle,
  type ScopedAskRow,
  type ScopedFindingRow,
  type ScopedView,
} from '../../core/view/scoped-view'
import { scopedFindingId } from '../../core/view/coordinator-page'
import { scopedAskId, scopedAskMark } from '../../core/view/scoped-plan'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import { SCOPED_QUIET_FOLD_ID, scopedStatusFolds, scopedStatusRows } from '../../core/view/scoped-status'
import { textLevelOf } from '../../core/view/status-page-parts'
import { degradedNotices, type DegradedSource } from '../../core/view/degraded'
import { emptyTab, type EmptyTabView } from '../../core/view/empty-tab'
import { tabBadge } from '../../core/view/tabs'
import type { Result } from '../app.contract'
import { fleetScopeId, SCOPE_ALL_ID } from '../view-limits'
import { renderVersion, scopedRowsVersion } from './render-version'
import { inVisitOrder, type PageVisit } from './page-visits'
import { isResumeResultDue, resumeAllGroupFields, stopFeedbackOf, withResumesOut } from './resume-all'
import type { ProjectSource } from './project-list'
import { NO_GROUP_MARK, rowsWithNeighbors, toneColor } from './row-view'
import { NO_STEPS } from './steps-view'
import { NO_SUGGESTED } from './suggested-view'
import { namedIn } from '../../core/view/go-there'
import {
  ancestorRailsOf,
  askRowToInboxRow,
  findingRowToInboxRow,
  makeStatusLine,
  type OwnRow,
  type ScopedRow,
} from './scoped-actions'
import { projectScopedPrs } from './scoped-prs'
import { joinedPoints, NO_POINTS } from './points-view'
import type { OwnPoints } from './scoped-points'
import type { ScopedActionTarget } from './scoped-targets'

type Inbox = Result<'loadInbox'>
type DirectoryEntry = Result<'loadSessions'>['entries'][number]
type StatusLine = Inbox['statusRows'][number]

const SCOPE_FLEET_RE = /^scope:fleet:([a-f0-9]{64})$/

function emptyScopedSession(scoped: ScopedView): EmptyTabView {
  return {
    sync: { ledger: scoped.canSayNothingNeeded ? { is: 'fresh' } : { is: 'unavailable', why: 'read-failed' } },
    statusPage: {
      isEmpty: scoped.status.nodes.length === 0,
      goal: null,
      canRestoreGoal: false,
      suggested: [],
      canUndoStart: false,
    },
    steps: { summary: null, note: null, needsYou: null, notIn: null, other: null },
    prs: { gh: { is: 'fresh' }, refresh: null },
    lastActions: {},
  }
}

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
    count: isCountInHeading ? 0 : rows.length,
    empty: '',
    rows,
    ...heading,
  }
}

function projectStatusRows(
  scoped: ScopedView,
  rows: ReturnType<typeof scopedStatusRows>,
  idOf: (key: SessionKey) => string,
  localHost?: string | null,
): StatusLine[] {
  return rows.map((row, n) => {
    const spaceAbove = n === 0 ? ITEM_GAP_PT : 0
    if (row.kind === 'quiet') {
      return makeStatusLine(SCOPED_QUIET_FOLD_ID, `Quiet ${row.count}`, {
        kind: 'quiet-fold',
        spaceAbove,
        foldOpen: row.open,
        actions: [
          {
            key: '',
            action: 'toggle-fold',
            tab: '',
            target: SCOPED_QUIET_FOLD_ID,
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
      const { askRow } = row
      const id = scopedAskId(askRow)
      const askMark = scopedAskMark(askRow)
      return makeStatusLine(`scoped-status-ask ${askRow.key}`, plainInline(askRow.ask.title), {
        kind: 'ask',
        spaceAbove,
        depth: row.depth,
        mark: askMark.text,
        color: toneColor(askMark.tone),
        branch,
        jointBeside,
        ask: id,
        actions: [
          {
            key: '',
            action: 'toggle-ask',
            tab: '',
            target: id,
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
      return makeStatusLine(row.id, plainInline(delegate.name), {
        kind: 'child',
        spaceAbove,
        depth: row.depth,
        mark: row.mark.text,
        color: toneColor(row.mark.tone),
        isMutedName: true,
        level: textLevelOf({ mark: row.mark.text }),
        detail: delegate.summary ? plainInline(delegate.summary) : '',
        running: row.mark.isRunning,
        branch,
        jointBeside,
      })
    }

    const { node, mark } = row
    const tone = mark.tone === 'warning' ? 'needsYou' : mark.tone
    const detail = node.orphanedUnder
      ? `Parent ${sessionDisplayName(node.orphanedUnder.name)} (${node.orphanedUnder.reason})`
      : plainInline(node.goal ?? node.head?.title ?? '')
    const sessionTarget = idOf(node.sessionKey)
    return makeStatusLine(row.id, scopedNodeTitle(node, scoped.scope, localHost), {
      spaceAbove,
      depth: node.depth,
      mark: mark.text,
      color: toneColor(tone),
      bold: row.bold,
      level: node.state === 'ended' ? 'faint' : 'plain',
      detail,
      stall: node.state === 'unreachable' ? 'unreachable' : '',
      running: node.state === 'running',
      branch,
      jointBeside,
      hasChildren: row.childCount > 0,
      actions: sessionTarget
        ? [
            {
              key: '',
              action: 'select-session',
              tab: '',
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
    agent: live.length > 0 ? `${live.length} active` : plural(combined.length, 'session', 'sessions'),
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
 * Projection from `buildScopedView` into an Exact `Result<'loadInbox'>` snapshot
 * plus an action-routing table mapping 64-hex keys to owning sessions. Only `visit` changes: it keeps the order shown.
 */
export function projectScopedSnapshot(input: {
  scopeId: string
  summaries: readonly SessionSummary[]
  degraded?: readonly DegradedSource[]
  unreadSessionKeys?: readonly SessionKey[]
  sameFindings?: SameFindings
  readFailedKeys?: readonly SessionKey[]
  rootKey?: SessionKey | null
  folds?: readonly string[]
  localHost?: string | null
  mode?: 'mobile' | 'desktop'
  now?: number
  idOfSessionKey?: (key: SessionKey) => string
  isReadOnlySession?: (summary: SessionSummary) => boolean
  isNotTakingPresses?: (key: SessionKey) => boolean
  expectedDigestOf?: (key: SessionKey, rowId: string) => string | undefined
  ownRowOf?: (key: SessionKey, rowId: string) => OwnRow | undefined
  ownPointsIn?: (key: SessionKey) => OwnPoints['session'] | undefined
  /** The person's projects, which the page's empty tabs list. */
  others?: ProjectSource | null
  /** The device's visit to the page. Without one, the rows are sorted afresh. */
  visit?: PageVisit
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
    unreadSessionKeys: input.unreadSessionKeys ?? [],
    sameFindings: input.sameFindings,
    readFailedKeys: input.readFailedKeys,
    mode: input.mode ?? 'desktop',
  })

  const actions = new Map<string, ScopedActionTarget>()
  const liveKeys = new Set(
    input.summaries.filter(s => s.state !== 'ended' && s.state !== 'unreachable').map(s => s.sessionKey),
  )
  const isLive = (key: SessionKey) => liveKeys.has(key)
  const sessions = { namedBy: namedIn(tree), idOf }
  // An answer on its way settles after its row has left the page, so each session's points stay with the page.
  const inScope = scoped.status.nodes.flatMap(({ sessionKey }) => {
    const own = input.ownPointsIn?.(sessionKey)
    return own ? [{ ...own, session: idOf(sessionKey) }] : []
  })
  const points: Inbox['points'] = { sessions: inScope, rows: [] }
  const { visit } = input
  const { unreadSessions } = scoped
  const sortedAsks = groupScopedAsks(scoped.asks, scope, isResumeResultDue(input.scopeId, now))
  const askOrder = { idOf: scopedAskId, kindOf: (r: ScopedAskRow) => askKindRank(r.ask.kind), unreadSessions }
  const groupedAsks = visit ? inVisitOrder(visit, 'asks', sortedAsks, askOrder) : sortedAsks
  const askGroups = groupedAsks.map(group => {
    const rows = group.rows.map(row => {
      const shown = askRowToInboxRow(row, idOf(row.sessionKey), actions, now, {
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
        ? resumeAllGroupFields(input.scopeId, group.rows, actions, now, isLive)
        : undefined
    return makeScopedRowGroup(group.id, group.title, rows, heading)
  })
  const asks = rowsWithNeighbors(askGroups)

  const sortedFindings = groupScopedFindings(scoped.findings, scope)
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
        findingRowToInboxRow(f, idOf(f.sessionKey), actions, now, {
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
  const findings = rowsWithNeighbors(findingGroups)

  const quietOpen = input.folds?.includes(SCOPED_QUIET_FOLD_ID) ?? false
  const statusTree = scopedStatusRows(scoped, quietOpen)
  const statusRows = projectStatusRows(scoped, statusTree, idOf, input.localHost)
  const prLines = projectScopedPrs(scoped, idOf, actions, {
    scopeId: input.scopeId,
    isReadOnly,
    expectedDigestOf: input.expectedDigestOf,
  })

  const notices = degradedNotices(scoped.degradedSources, 'exact')
  const textBanner = (id: string, b: Pick<BannerView, 'lead' | 'body' | 'tone'>): Inbox['banners'][number] => ({
    id,
    title: b.lead,
    body: b.body ?? '',
    tone: b.tone,
    key: '',
    label: '',
    disabled: false,
  })
  const banners: Inbox['banners'] = [
    ...notices.map((notice, n) => textBanner(`scoped-degraded-${n}`, { ...notice, tone: 'warning' })),
    ...scopedNotTakingPressesBanners(scoped.status.nodes, input.isNotTakingPresses ?? (() => false)).map(b =>
      textBanner(b.kind, b),
    ),
  ]

  const tabCounts = { needsYou: asks.length, findings: findings.length, prs: prLines.length }
  const emptySource = emptyScopedSession(scoped)
  const hasEmptyTab = Object.values(tabCounts).includes(0)
  const others = (hasEmptyTab || input.others?.hasOpenRow ? input.others?.list() : null) ?? null
  const projects = others?.projects ?? []
  const listsProjects = input.others?.isOfSession === true
  const isListed = projects.length > 0
  const asksEmpty = emptyTab(emptySource, {
    tab: 'needsYou',
    agent: null,
    drawn: asks.length,
    hasBlocker: false,
    unreadSessions: scoped.unreadSessions,
    listsProjects,
  })
  const findsEmpty = emptyTab(emptySource, {
    tab: 'findings',
    agent: null,
    drawn: findings.length,
    hasBlocker: false,
    unreadSessions: scoped.unreadSessions,
    listsProjects,
  })
  const prsEmpty = emptyTab(emptySource, {
    tab: 'prs',
    place: 'scope',
    drawn: prLines.length,
    isFetchingPrs: false,
    unreadSessions: scoped.unreadSessions,
    listsProjects,
  })
  const base: Omit<Inbox, 'key'> = {
    rowVersion: scopedRowsVersion(asks, findings, askGroups),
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
    statusError: '',
    asks,
    findings,
    askGroups,
    findingGroups,
    asksEmptyTitle: asksEmpty?.title ?? '',
    asksEmptyHint: isListed
      ? ''
      : (asksEmpty?.hint ??
        (scoped.counts.running > 0 ? `${scoped.counts.running} running` : 'All sessions in this scope are clear.')),
    findsEmptyTitle: findsEmpty?.title ?? '',
    findsEmptyHint: isListed
      ? ''
      : (findsEmpty?.hint ?? (scoped.counts.sessions > 0 ? 'Observations across active sessions appear here.' : '')),
    prLines,
    projects,
    points: joinedPoints(others?.points ?? NO_POINTS, points),
    prNotice: '',
    prNoticeTone: '',
    prEmptyTitle: prsEmpty?.title ?? '',
    prEmptyHint: isListed ? '' : (prsEmpty?.hint ?? ''),
    asksBadge: tabBadge('needsYou', tabCounts) ?? '',
    findsBadge: tabBadge('findings', tabCounts) ?? '',
    prsBadge: tabBadge('prs', { ...tabCounts, prs: scoped.counts.prs }) ?? '',
    foldPlans: [{ tab: 'status', statusFolds: scopedStatusFolds(statusTree), openAtFirst: [], rows: [], records: [] }],
    statusGoalHint: '',
    statusGoalId: 'goal',
    statusNameId: 'name',
    statusGoalKey: '',
    statusSubmitLabel: '',
    statusLabel: scopeName,
    statusMark: scoped.counts.asks > 0 ? '?' : scoped.counts.running > 0 ? '●' : '○',
    statusMarkColor: toneColor(scoped.counts.asks > 0 ? 'needsYou' : scoped.counts.running > 0 ? 'working' : null),
    statusHasGoal: true,
    statusIsMet: scoped.counts.asks === 0 && scoped.counts.running === 0 && scoped.canSayNothingNeeded,
    statusTitle: scopeName,
    statusDetail: `${plural(scoped.counts.sessions, 'session', 'sessions')} · ${scoped.counts.running} running · ${scoped.counts.asks} waiting`,
    statusSegments: [],
    statusBarLabel: '',
    statusNotes: [],
    ...NO_STEPS,
    statusSuggested: NO_SUGGESTED,
    statusHeadingActions: [],
    statusActions: [],
    statusRows,
    statusVersion: renderVersion(statusRows),
    questionCount: asks.length,
    taskCount: 0,
    banners,
  }

  return { view: { ...base, key: input.scopeId } as Inbox, actions }
}
