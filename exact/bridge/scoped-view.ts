import { createHash } from 'node:crypto'
import type { Scope, SessionKey, SessionSummary } from '../../core/domain/session-tree'
import { buildSessionTree } from '../../core/domain/session-tree'
import { groupEmptyText } from '../../core/view/banners'
import { ROW_COPY } from '../../core/view/rows'
import {
  buildScopedView,
  type DegradedSource,
  type ScopedStatusNode,
  type ScopedView,
} from '../../core/view/scoped-view'
import { emptyTab } from '../../core/view/empty-tab'
import type { SessionView } from '../../core/view/session-view'
import { tabBadge } from '../../core/view/tabs'
import type { Result } from '../app.contract'
import { fleetScopeId, SCOPE_ALL_ID } from '../view-limits'
import { renderVersion } from './render-version'
import { toneColor } from './row-view'
import {
  askRowToInboxRow,
  makeScopedButton,
  projectScopedPrs,
  scopedVersion,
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

function linkRowNeighbors(rows: ScopedRow[]): void {
  if (rows.length === 0) return
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.next = rows[(i + 1) % rows.length]!.id
    rows[i]!.previous = rows[(i - 1 + rows.length) % rows.length]!.id
  }
}

function makeStatusLine(id: string, title: string, values: Partial<StatusLine> = {}): StatusLine {
  return {
    id,
    seen: [],
    kind: 'milestone',
    title,
    detail: '',
    was: '',
    mark: '',
    color: toneColor(null),
    bold: false,
    isMutedName: false,
    level: 'plain',
    isPartTitle: false,
    depth: 0,
    stall: '',
    merged: '',
    branch: '',
    running: false,
    padTop: 4,
    padBottom: 4,
    spaceAbove: 0,
    pathLine: '',
    jointArm: '',
    jointBeside: '',
    hasChildren: false,
    foldCount: 0,
    foldOpen: true,
    actions: [],
    ...values,
  }
}

function ancestorRailsOf(ancestors: readonly boolean[]): string {
  const depths: number[] = []
  for (let d = 0; d < ancestors.length; d++) {
    if (ancestors[d]) depths.push(d)
  }
  if (depths.length === 0) return ''
  if (depths.length === 1 && depths[0] === 0) return 'connector'
  return `rails:,${depths.join(',')},`
}

function projectStatusNodes(
  nodes: readonly ScopedStatusNode[],
  opts: {
    scopeId: string
    idOf: (k: SessionKey) => string
    isReadOnly: (k: SessionKey) => boolean
    expectedDigestOf?: (k: SessionKey, rowId: string) => string | undefined
  },
  actions: Map<string, ScopedActionTarget>,
  now: number,
): StatusLine[] {
  const { scopeId, idOf, isReadOnly, expectedDigestOf } = opts
  const rows: StatusLine[] = []

  const visit = (node: ScopedStatusNode, ownBranch: 'mid' | 'last' | null, ancestorHasMore: readonly boolean[]) => {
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
    const hasChildren = node.asks.length > 0 || node.delegates.length > 0 || node.children.length > 0
    const detail = node.orphanedUnder
      ? `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`
      : (node.goal ?? node.head?.title ?? '')
    rows.push(
      makeStatusLine(`scoped-node ${node.sessionKey}`, `${node.sessionName} (${node.agent} · ${node.host})`, {
        kind: 'milestone',
        seen: [], // Invariant: marksChildStatusSeen === false
        depth: node.depth,
        mark,
        color: toneColor(tone),
        bold: node.role === 'coordinator' || node.depth === 0,
        level: node.state === 'ended' ? 'faint' : 'plain',
        detail,
        stall: node.state === 'unreachable' ? 'unreachable' : '',
        running: node.state === 'running',
        branch: node.depth > 0 ? (ownBranch ?? '') : '',
        jointBeside: node.depth >= 2 ? ancestorRailsOf(ancestorHasMore) : '',
        hasChildren,
        foldCount: hasChildren ? node.asks.length + node.delegates.length + node.children.length : 0,
        foldOpen: true,
      }),
    )

    const childAncestors = ownBranch === null ? ancestorHasMore : [...ancestorHasMore, ownBranch === 'mid']
    const childConnector = node.depth >= 1 ? ancestorRailsOf(childAncestors) : ''

    for (let i = 0; i < node.asks.length; i++) {
      const askRow = node.asks[i]!
      const isLast = i === node.asks.length - 1 && node.delegates.length === 0 && node.children.length === 0
      const catalogId = idOf(askRow.sessionKey)
      const projected = askRowToInboxRow(askRow, catalogId, actions, now, {
        scopeId,
        readOnly: isReadOnly(askRow.sessionKey),
        expectedDigest: expectedDigestOf?.(askRow.sessionKey, askRow.ask.id),
      })
      const pressActions = projected.actions
        .filter(a => a.command === 'press')
        .map(a => ({
          key: a.key,
          collapse: '',
          action: a.command,
          target: `scoped:${askRow.key}`,
          label: a.label,
          text: '',
          emphasis: a.emphasis,
          disabled: a.disabled,
        }))
      const hasReply = projected.actions.some(a => a.command === 'reply')
      const hasAnswerPress = projected.actions.some(a => a.command === 'press' && a.label !== 'Dismiss')
      const statusActions = hasReply
        ? [
            ...pressActions,
            {
              key: '',
              collapse: '',
              action: 'show-ask',
              target: `scoped:${askRow.key}`,
              label: hasAnswerPress ? 'Open ask' : 'Reply',
              text: '',
              emphasis: hasAnswerPress ? 'quiet' : 'primary',
              disabled: false,
            },
          ]
        : pressActions
      rows.push(
        makeStatusLine(`scoped-status-ask ${askRow.key}`, askRow.ask.title, {
          kind: 'ask',
          seen: [],
          depth: node.depth + 1,
          mark: projected.mark,
          color: toneColor('needsYou'),
          level: 'plain',
          detail: askRow.ask.context ?? '',
          branch: isLast ? 'last' : 'mid',
          jointBeside: childConnector,
          jointArm: '',
          actions: statusActions,
        }),
      )
    }

    for (let i = 0; i < node.delegates.length; i++) {
      const d = node.delegates[i]!
      const isLast = i === node.delegates.length - 1 && node.children.length === 0
      const dTone = d.status === 'blocked' ? 'needsYou' : d.status === 'working' ? 'working' : 'done'
      rows.push(
        makeStatusLine(`scoped-del ${node.sessionKey} ${d.name} ${i}`, d.name, {
          kind: 'child',
          seen: [],
          depth: node.depth + 1,
          mark: d.status === 'working' ? '●' : d.status === 'blocked' ? '!' : '✓',
          color: toneColor(dTone),
          isMutedName: true,
          level: 'muted',
          detail: d.summary ?? '',
          running: d.status === 'working',
          branch: isLast ? 'last' : 'mid',
          jointBeside: childConnector,
          jointArm: '',
        }),
      )
    }

    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i]!
      const childOwn = i === node.children.length - 1 ? 'last' : 'mid'
      visit(child, childOwn, childAncestors)
    }
  }

  for (const node of nodes) visit(node, null, [])
  return rows
}

/**
 * Prepends `All sessions` and coordinator `Fleet: ...` entries ahead of session entries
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
  const totalAsks = combined.reduce((sum, e) => sum + e.asks, 0)
  const anyWaiting = combined.some(e => e.state === 'waiting') || totalAsks > 0
  const anyWorking = combined.some(e => e.state === 'working')
  const allEntry: DirectoryEntry = {
    id: SCOPE_ALL_ID,
    session: SCOPE_ALL_ID,
    name: 'All sessions',
    project: '',
    location: '',
    host: 'scope',
    agent: `${combined.length} sessions`,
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
    name: `Fleet: ${root.name}`,
    project: '',
    location: '',
    host: 'fleet',
    agent: 'Coordinator fleet',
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
    scopeName = rootSummary ? `Fleet: ${rootSummary.name}` : 'Fleet'
  } else if (input.scopeId !== SCOPE_ALL_ID) {
    const single =
      tree.byKey.get(input.scopeId)?.summary ?? input.summaries.find(s => idOf(s.sessionKey) === input.scopeId)
    if (single) {
      scope = { kind: 'session', sessionKey: single.sessionKey }
      scopeName = single.name
    }
  }

  const scoped = buildScopedView({
    summaries: input.summaries,
    scope,
    degradedSources: input.degraded ?? [],
    mode: input.mode ?? 'desktop',
  })

  const actions = new Map<string, ScopedActionTarget>()
  const asks = scoped.asks.map(row =>
    askRowToInboxRow(row, idOf(row.sessionKey), actions, now, {
      scopeId: input.scopeId,
      readOnly: isReadOnly(row.sessionKey),
      expectedDigest: input.expectedDigestOf?.(row.sessionKey, row.ask.id),
    }),
  )
  linkRowNeighbors(asks)

  const findings: ScopedRow[] = scoped.findings.map(f => {
    const catalogId = idOf(f.sessionKey)
    const rowId = f.finding.id
    const rowVersion = f.finding.rowVersion ?? null
    const expectedDigest = input.expectedDigestOf?.(f.sessionKey, rowId)
    const readOnly = isReadOnly(f.sessionKey)
    const version = scopedVersion(['finding', input.scopeId, f.sessionKey, rowId, f.finding.at, rowVersion ?? ''])
    const isRemote = f.host !== '' && f.host !== 'local'
    const buttons = [
      makeScopedButton({
        scopeId: input.scopeId,
        sessionKey: f.sessionKey,
        catalogId,
        rowId,
        version,
        rowVersion,
        expectedDigest,
        press: { action: 'dismiss', id: rowId },
        label: 'Dismiss',
        emphasis: 'quiet',
        command: 'press',
        isRemote,
        readOnly,
        actions,
      }),
      makeScopedButton({
        scopeId: input.scopeId,
        sessionKey: f.sessionKey,
        catalogId,
        rowId,
        version,
        rowVersion,
        expectedDigest,
        press: { action: 'type', id: rowId, text: '' },
        label: 'Reply',
        emphasis: 'quiet',
        command: 'reply',
        isRemote,
        readOnly,
        actions,
      }),
    ]
    const sourceText = `${[...f.lineage, f.sessionName].join(' › ')} · ${f.host}`
    return {
      id: `scoped:${f.key}`,
      version,
      latestUndo: false,
      next: '',
      previous: '',
      collapse: '',
      kind: 'finding',
      title: f.finding.title,
      detail: '',
      context: sourceText,
      recommendation: '',
      feedback: '',
      feedbackTone: '',
      hasTree: false,
      state: 'open',
      mark: '◆',
      actions: buttons,
      shownActions: buttons,
      allActions: buttons,
      titleParts: [
        { id: '0', text: f.finding.title, bold: false, italic: false, code: false, strike: false, href: '' },
      ],
      detailParts: [],
      contextParts: [{ id: '0', text: sourceText, bold: false, italic: false, code: false, strike: false, href: '' }],
      holdsUpParts: [],
      earlierParts: [],
      options: [],
      allOptions: [],
      replyHint: `Reply to ${f.sessionName}…`,
      fileLabel: '',
      fileName: '',
      age: '',
      markTone: 'findings',
      markColor: toneColor('findings'),
      waiting: true,
      running: false,
    } as unknown as ScopedRow
  })
  linkRowNeighbors(findings)

  const statusRows = projectStatusNodes(
    scoped.status.nodes,
    { scopeId: input.scopeId, idOf, isReadOnly, expectedDigestOf: input.expectedDigestOf },
    actions,
    now,
  )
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
    askGroups: [
      {
        id: 'questions',
        title: 'Asks across scope',
        mark: '?',
        tone: 'needsYou',
        color: toneColor('needsYou'),
        count: asks.length,
        empty: asks.length === 0 ? groupEmptyText('Questions') : '',
        rows: asks,
        closed: [],
        closedAll: [],
        closedLabel: '',
        earlierLabel: '',
      },
    ],
    findingGroups: [
      {
        id: 'findings',
        title: 'Finds across scope',
        mark: '◆',
        tone: 'findings',
        color: toneColor('findings'),
        count: findings.length,
        empty: findings.length === 0 ? groupEmptyText('Findings') : '',
        rows: findings,
        closed: [],
        closedAll: [],
        closedLabel: '',
        earlierLabel: '',
      },
    ],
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
