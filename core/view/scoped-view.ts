import {
  askUrgencyTier,
  buildSessionTree,
  compareSummaryAsks,
  hasLiveSession,
  resolveScope,
  sessionDisplayName,
  type AskUrgencyTier,
  type OrphanProvenance,
  type Scope,
  type SessionKey,
  type SessionState,
  type SessionSummary,
  type SummaryAsk,
  type SummaryDelegate,
  type SummaryFinding,
  type SummaryPr,
  type TreeNode,
} from '../domain/session-tree'
import { API_ERROR_STOPS, isApiErrorStop } from './scoped-resume'

/** Globally unique key (`${sessionKey}/${rowId}`) for cross-session view reconciliation and motion. */
type ScopedRowKey = string

export function scopedRowKey(sessionKey: SessionKey, rowId: string): ScopedRowKey {
  return `${sessionKey}/${rowId}`
}

export type DegradedSource = {
  provider: string
  host: string
  why: string
  since: number
  affectedSessionKeys: SessionKey[]
}

export type ScopedAskRow = {
  key: ScopedRowKey
  sessionKey: SessionKey
  sessionName: string
  parentName: string | null
  lineage: readonly string[]
  host: string
  agent: string
  goal: string | null
  tier: AskUrgencyTier
  ask: SummaryAsk
  canFocus: boolean
  autoExpand: boolean
}

export type ScopedFindingRow = {
  key: ScopedRowKey
  sessionKey: SessionKey
  sessionName: string
  lineage: readonly string[]
  host: string
  finding: SummaryFinding
}

export type ScopedPrRow = {
  key: ScopedRowKey
  owningSessionKey: SessionKey
  owningSessionName: string
  owningHost: string
  alsoMentionedIn: SessionKey[]
  alsoMentionedNames: string[]
  pr: SummaryPr
}

export type ScopedStatusNode = {
  sessionKey: SessionKey
  sessionName: string
  agent: string
  host: string
  project: string | null
  depth: number
  role: SessionSummary['role']
  state: SessionState
  goal: string | null
  head: SessionSummary['head']
  orphanedUnder: OrphanProvenance | null
  isUnread: boolean
  delegates: readonly SummaryDelegate[]
  asks: readonly ScopedAskRow[]
  children: ScopedStatusNode[]
}

export type ScopeChip = {
  id: string
  scope: Scope
  label: string
  active: boolean
  asks: number
  sessions: number
}

export type ScopedView = {
  scope: Scope
  isMultiSession: boolean
  marksChildStatusSeen: boolean
  canSayNothingNeeded: boolean
  degradedSources: DegradedSource[]
  /** Sessions in the scope that the look knows of but has not read yet. */
  unreadSessions: number
  counts: {
    asks: number
    findings: number
    prs: number
    sessions: number
    running: number
    waiting: number
  }
  elsewhereAsks: number
  status: {
    nodes: ScopedStatusNode[]
  }
  asks: ScopedAskRow[]
  findings: ScopedFindingRow[]
  prs: ScopedPrRow[]
  chips: ScopeChip[]
}

function consolidateDegraded(
  explicit: readonly DegradedSource[],
  scopedSummaries: readonly SessionSummary[],
): DegradedSource[] {
  const bySource = new Map<
    string,
    { provider: string; host: string; why: string; since: number; keys: Set<SessionKey> }
  >()
  const add = (provider: string, host: string, why: string, since: number, keys: readonly SessionKey[]) => {
    const id = `${provider}\0${host}`
    const prev = bySource.get(id)
    if (!prev) {
      bySource.set(id, { provider, host, why, since, keys: new Set(keys) })
      return
    }
    if (why && !prev.why) prev.why = why
    if (since > 0 && (prev.since === 0 || since < prev.since)) prev.since = since
    for (const k of keys) prev.keys.add(k)
  }

  for (const d of explicit) add(d.provider, d.host, d.why, d.since, d.affectedSessionKeys)
  for (const s of scopedSummaries) {
    if (s.state !== 'unreachable') continue
    add(s.provider, s.host, s.unreachableWhy ?? 'Host is unreachable.', s.unreachableSince ?? s.writtenAt, [
      s.sessionKey,
    ])
  }

  return [...bySource.values()]
    .map(d => ({
      provider: d.provider,
      host: d.host,
      why: d.why,
      since: d.since,
      affectedSessionKeys: [...d.keys].sort(),
    }))
    .sort((a, b) => a.host.localeCompare(b.host) || a.provider.localeCompare(b.provider))
}

function isSameScope(a: Scope, b: Scope): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'fleet' && b.kind === 'fleet') return a.rootKey === b.rootKey
  if (a.kind === 'session' && b.kind === 'session') return a.sessionKey === b.sessionKey
  return true
}

function countSubtreeAsks(node: TreeNode): { asks: number; sessions: number } {
  let asks = node.summary.state === 'ended' ? 0 : node.summary.asks.length
  let sessions = node.summary.state === 'ended' ? 0 : 1
  for (const child of node.children) {
    const sub = countSubtreeAsks(child)
    asks += sub.asks
    sessions += sub.sessions
  }
  return { asks, sessions }
}

/**
 * Projects a platform-agnostic `SessionSummary[]` list and target `Scope` into a 4-facet `ScopedView`.
 * Guarantees unique row keys (`sessionKey/rowId`), preserves `marksChildStatusSeen = false` in multi-session
 * scopes, suppresses false empty states while any source is degraded, deduplicates PRs by branch owner,
 * and orders Mobile asks deterministically across Urgency Tiers 1 -> 2 -> 3.
 */
export function buildScopedView(input: {
  summaries: readonly SessionSummary[]
  scope: Scope
  degradedSources?: readonly DegradedSource[]
  unreadSessionKeys?: readonly SessionKey[]
  mode?: 'desktop' | 'mobile'
  focusedSessionKey?: SessionKey | null
}): ScopedView {
  const mode = input.mode ?? 'desktop'
  const unreadKeys = new Set(input.unreadSessionKeys)
  const fullTree = buildSessionTree(input.summaries)
  const inScope = resolveScope(fullTree, input.scope)
  const isMultiSession = input.scope.kind !== 'session'

  const lineages = new Map<SessionKey, readonly string[]>()
  for (const node of fullTree.byKey.values()) {
    const names: string[] = []
    const seen = new Set<SessionKey>([node.summary.sessionKey])
    let cur = node.parentKey
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const pNode = fullTree.byKey.get(cur)
      if (!pNode) break
      names.push(pNode.summary.name)
      cur = pNode.parentKey
    }
    lineages.set(node.summary.sessionKey, names.reverse())
  }

  const rawAsks: ScopedAskRow[] = []
  const findings: ScopedFindingRow[] = []
  let running = 0
  let waiting = 0
  let activeSessions = 0

  const prMap = new Map<
    string,
    {
      pr: SummaryPr
      owner: SessionSummary
      mentioned: Map<SessionKey, string>
    }
  >()

  const toScopedAsk = (s: SessionSummary, ask: SummaryAsk): ScopedAskRow => {
    const lineage = lineages.get(s.sessionKey) ?? []
    return {
      key: scopedRowKey(s.sessionKey, ask.id),
      sessionKey: s.sessionKey,
      sessionName: s.name,
      parentName: lineage.at(-1) ?? null,
      lineage,
      host: s.host,
      agent: s.agent,
      goal: s.goal,
      tier: askUrgencyTier(ask),
      ask,
      canFocus: s.capabilities.canFocus,
      autoExpand: false,
    }
  }

  for (const s of inScope) {
    if (s.state !== 'ended') {
      activeSessions++
      if (s.state !== 'unreachable') {
        if (s.state === 'running' || s.isTurnRunning) running++
        if (s.state === 'waiting' || s.asks.length > 0) waiting++
      }
      for (const ask of s.asks) rawAsks.push(toScopedAsk(s, ask))
      for (const finding of s.findings) {
        findings.push({
          key: scopedRowKey(s.sessionKey, finding.id),
          sessionKey: s.sessionKey,
          sessionName: s.name,
          lineage: lineages.get(s.sessionKey) ?? [],
          host: s.host,
          finding,
        })
      }
      for (const pr of s.prs) {
        const refKey = pr.ref.toLowerCase()
        const existing = prMap.get(refKey)
        if (!existing) {
          prMap.set(refKey, {
            pr,
            owner: s,
            mentioned: new Map(),
          })
          continue
        }
        const takesOwnership =
          (pr.isBranchOwner && !existing.pr.isBranchOwner) ||
          (pr.isBranchOwner === existing.pr.isBranchOwner && pr.updatedAt > existing.pr.updatedAt)
        if (takesOwnership) {
          existing.mentioned.set(existing.owner.sessionKey, existing.owner.name)
          existing.pr = pr
          existing.owner = s
        } else {
          existing.mentioned.set(s.sessionKey, s.name)
        }
      }
    }
  }

  rawAsks.sort((a, b) =>
    compareSummaryAsks({ sessionKey: a.sessionKey, ask: a.ask }, { sessionKey: b.sessionKey, ask: b.ask }, mode),
  )
  const asks = rawAsks.map((row, idx) => (mode === 'mobile' && idx === 0 ? { ...row, autoExpand: true } : row))

  const buildStatusNode = (node: TreeNode, depth: number): ScopedStatusNode => ({
    sessionKey: node.summary.sessionKey,
    sessionName: node.summary.name,
    agent: node.summary.agent,
    host: node.summary.host,
    project: node.summary.project,
    depth,
    role: node.summary.role,
    state: node.summary.state,
    goal: node.summary.goal,
    head: node.summary.head,
    orphanedUnder: node.orphanedUnder,
    isUnread: unreadKeys.has(node.summary.sessionKey),
    delegates: node.summary.delegates,
    asks: node.summary.state === 'ended' ? [] : node.summary.asks.map(ask => toScopedAsk(node.summary, ask)),
    children: node.children
      .filter(c => hasLiveSession(c) || c.summary.counts.needsYou > 0)
      .map(child => buildStatusNode(child, depth + 1)),
  })

  const statusRoots: TreeNode[] =
    input.scope.kind === 'all'
      ? fullTree.roots.filter(hasLiveSession)
      : input.scope.kind === 'fleet'
        ? (() => {
            const r = fullTree.byKey.get(input.scope.rootKey)
            return r ? [r] : []
          })()
        : (() => {
            const n = fullTree.byKey.get(input.scope.sessionKey)
            return n ? [{ ...n, children: [] }] : []
          })()
  const statusNodes = statusRoots.map(root => buildStatusNode(root, 0))

  const prs: ScopedPrRow[] = [...prMap.values()]
    .map(({ pr, owner, mentioned }) => {
      mentioned.delete(owner.sessionKey)
      const sortedMentions = [...mentioned.entries()].sort(([a], [b]) => a.localeCompare(b))
      return {
        key: scopedRowKey(owner.sessionKey, `pr:${pr.ref}`),
        owningSessionKey: owner.sessionKey,
        owningSessionName: owner.name,
        owningHost: owner.host,
        alsoMentionedIn: sortedMentions.map(([k]) => k),
        alsoMentionedNames: sortedMentions.map(([, name]) => name),
        pr,
      }
    })
    .sort((a, b) => b.pr.updatedAt - a.pr.updatedAt || a.pr.ref.localeCompare(b.pr.ref))

  const scopeSessionKey = input.scope.kind === 'session' ? input.scope.sessionKey : null
  const relevantExplicitDegraded = (input.degradedSources ?? []).filter(d => {
    if (input.scope.kind === 'all') return true
    if (d.affectedSessionKeys.length === 0) {
      return (
        input.scope.kind === 'fleet' ||
        inScope.length === 0 ||
        (scopeSessionKey !== null && scopeSessionKey.startsWith(`${d.provider}:`))
      )
    }
    const inScopeKeys = new Set(inScope.map(s => s.sessionKey))
    return d.affectedSessionKeys.some(k => inScopeKeys.has(k))
  })
  const degradedSources = consolidateDegraded(relevantExplicitDegraded, inScope)
  const unreadSessions = inScope.filter(s => s.state !== 'ended' && unreadKeys.has(s.sessionKey)).length

  const inScopeKeys = new Set(inScope.map(s => s.sessionKey))
  let elsewhereAsks = 0
  let totalAsks = 0
  let totalActiveSessions = 0
  for (const { summary: s } of fullTree.byKey.values()) {
    if (s.state === 'ended') continue
    totalActiveSessions++
    totalAsks += s.asks.length
    if (!inScopeKeys.has(s.sessionKey)) elsewhereAsks += s.asks.length
  }

  const chips: ScopeChip[] = [
    {
      id: 'all',
      scope: { kind: 'all' },
      label: 'All',
      active: input.scope.kind === 'all',
      asks: totalAsks,
      sessions: totalActiveSessions,
    },
  ]

  for (const fleetRoot of fullTree.fleets) {
    const fleetScope: Scope = { kind: 'fleet', rootKey: fleetRoot.summary.sessionKey }
    const sub = countSubtreeAsks(fleetRoot)
    chips.push({
      id: `fleet:${fleetRoot.summary.sessionKey}`,
      scope: fleetScope,
      label: `Fleet: ${fleetRoot.summary.name}`,
      active: isSameScope(input.scope, fleetScope),
      asks: sub.asks,
      sessions: sub.sessions,
    })
  }

  const focusedKey = input.scope.kind === 'session' ? input.scope.sessionKey : (input.focusedSessionKey ?? null)
  if (focusedKey) {
    const node = fullTree.byKey.get(focusedKey)
    const sessionScope: Scope = { kind: 'session', sessionKey: focusedKey }
    chips.push({
      id: `session:${focusedKey}`,
      scope: sessionScope,
      label: node ? `Follow: ${node.summary.name}` : 'Follow',
      active: isSameScope(input.scope, sessionScope),
      asks: node && node.summary.state !== 'ended' ? node.summary.asks.length : 0,
      sessions: node && node.summary.state !== 'ended' ? 1 : 0,
    })
  }

  return {
    scope: input.scope,
    isMultiSession,
    marksChildStatusSeen: !isMultiSession,
    canSayNothingNeeded: degradedSources.length === 0 && unreadSessions === 0 && asks.length === 0,
    degradedSources,
    unreadSessions,
    counts: {
      asks: asks.length,
      findings: findings.length,
      prs: prs.length,
      sessions: activeSessions,
      running,
      waiting,
    },
    elsewhereAsks,
    status: { nodes: statusNodes },
    asks,
    findings,
    prs,
    chips,
  }
}

type ScopedAskGroup = {
  id: string
  title: string
  urgent: boolean
  rows: ScopedAskRow[]
}

type ScopedFindingGroup = {
  id: string
  title: string
  rows: ScopedFindingRow[]
}

function isDefaultHost(host: string, localHost?: string | null): boolean {
  const h = host.trim().toLowerCase()
  if (!h || h === 'local' || h === 'localhost') return true
  const lh = localHost?.trim().toLowerCase()
  return Boolean(lh && h === lh)
}

function isDefaultAgent(agent: string | null | undefined): boolean {
  const a = agent?.trim().toLowerCase() ?? ''
  return !a || a === 'claude' || a === 'claude code' || a === 'agent' || a === 'unknown agent'
}

/** Concise provenance suffix; omits default local Claude noise. */
export function scopedRowOrigin(host: string, agent?: string | null, localHost?: string | null): string | null {
  const parts: string[] = []
  if (agent && !isDefaultAgent(agent)) parts.push(agent.trim())
  if (host && !isDefaultHost(host, localHost)) parts.push(host.trim())
  return parts.length > 0 ? parts.join(' · ') : null
}

/** Clean status node label with only non-default host/agent provenance. */
export function scopedNodeTitle(node: ScopedStatusNode, scope?: Scope, localHost?: string | null): string {
  const name = sessionDisplayName(node.sessionName)
  if (scope?.kind === 'session') return name
  const origin = scopedRowOrigin(node.host, node.agent, localHost)
  return origin ? `${name} (${origin})` : name
}

/** True when a status node has no live work, head, asks, or active delegates/children. */
export function isQuietStatusNode(node: ScopedStatusNode): boolean {
  if (node.isUnread || node.state === 'running' || node.state === 'waiting' || node.state === 'unreachable') {
    return false
  }
  if (node.asks.length > 0 || Boolean(node.head?.title) || node.orphanedUnder !== null) {
    return false
  }
  if (node.delegates.some(d => d.status !== 'finished')) return false
  return node.children.every(isQuietStatusNode)
}

/** Splits root status nodes into active nodes and quiet (foldable) nodes. */
export function partitionStatusNodes(nodes: readonly ScopedStatusNode[]): {
  active: ScopedStatusNode[]
  quiet: ScopedStatusNode[]
} {
  const active: ScopedStatusNode[] = []
  const quiet: ScopedStatusNode[] = []
  for (const node of nodes) {
    if (isQuietStatusNode(node)) quiet.push(node)
    else active.push(node)
  }
  return { active, quiet }
}

function askGroupKey(row: ScopedAskRow): { id: string; label: string } {
  const root = row.lineage[0]
  if (root) return { id: `domain:${root}`, label: sessionDisplayName(root) }
  return { id: `session:${row.sessionKey}`, label: sessionDisplayName(row.sessionName) }
}

/**
 * Groups asks into Tier-1 hard stops first, then by domain/session to curb switching cost. A multi-session scope puts
 * the stops an API error caused in their own group first, whose heading resumes them all. `showsResumeResult` keeps
 * that group while Resume all's result shows, after its last stop has gone.
 */
export function groupScopedAsks(
  asks: readonly ScopedAskRow[],
  scope?: Scope,
  showsResumeResult = false,
): ScopedAskGroup[] {
  const isMultiSession = scope !== undefined && scope.kind !== 'session'
  const apiErrorStops: ScopedAskRow[] = []
  const urgent: ScopedAskRow[] = []
  const byDomain = new Map<string, { label: string; hasTier2: boolean; latestAt: number; rows: ScopedAskRow[] }>()
  for (const row of asks) {
    if (isMultiSession && isApiErrorStop(row)) {
      apiErrorStops.push(row)
      continue
    }
    if (row.tier === 1) {
      urgent.push(row)
      continue
    }
    const { id, label } = askGroupKey(row)
    let entry = byDomain.get(id)
    if (!entry) {
      entry = { label, hasTier2: false, latestAt: 0, rows: [] }
      byDomain.set(id, entry)
    }
    if (row.tier === 2) entry.hasTier2 = true
    if (row.ask.at > entry.latestAt) entry.latestAt = row.ask.at
    entry.rows.push(row)
  }
  const groups: ScopedAskGroup[] = []
  if (apiErrorStops.length > 0 || (isMultiSession && showsResumeResult))
    groups.push({ ...API_ERROR_STOPS, urgent: true, rows: apiErrorStops })
  if (urgent.length > 0) {
    groups.push({ id: 'urgent', title: 'Needs you now', urgent: true, rows: urgent })
  }
  const domainGroups = [...byDomain.entries()].sort(([, a], [, b]) => {
    if (a.hasTier2 !== b.hasTier2) return a.hasTier2 ? -1 : 1
    if (a.latestAt !== b.latestAt) return b.latestAt - a.latestAt
    return a.label.localeCompare(b.label)
  })
  const singleScopedGroup = Boolean(scope && scope.kind !== 'all') && domainGroups.length === 1
  for (const [id, entry] of domainGroups) {
    groups.push({
      id,
      title: singleScopedGroup ? 'Asks' : entry.label,
      urgent: false,
      rows: entry.rows,
    })
  }
  return groups
}

/** Groups findings by domain/session, newest first. */
export function groupScopedFindings(findings: readonly ScopedFindingRow[], scope?: Scope): ScopedFindingGroup[] {
  const byDomain = new Map<string, { label: string; latestAt: number; rows: ScopedFindingRow[] }>()
  for (const row of findings) {
    const root = row.lineage[0]
    const id = root ? `domain:${root}` : `session:${row.sessionKey}`
    const label = sessionDisplayName(root ?? row.sessionName)
    let entry = byDomain.get(id)
    if (!entry) {
      entry = { label, latestAt: 0, rows: [] }
      byDomain.set(id, entry)
    }
    if (row.finding.at > entry.latestAt) entry.latestAt = row.finding.at
    entry.rows.push(row)
  }
  const sorted = [...byDomain.entries()].sort(([, a], [, b]) => {
    if (a.latestAt !== b.latestAt) return b.latestAt - a.latestAt
    return a.label.localeCompare(b.label)
  })
  const singleScopedGroup = Boolean(scope && scope.kind !== 'all') && sorted.length === 1
  return sorted.map(([id, entry]) => ({
    id,
    title: singleScopedGroup ? 'Findings' : entry.label,
    rows: entry.rows,
  }))
}
