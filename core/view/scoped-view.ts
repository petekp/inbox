import {
  buildSessionTree,
  hasLiveSession,
  resolveScope,
  sessionDisplayName,
  type OrphanProvenance,
  type Scope,
  type SessionKey,
  type SessionState,
  type SessionSummary,
  type SummaryAsk,
  type SummaryDelegate,
  type SummaryFinding,
  type SummaryPr,
  type SummaryStep,
  type TreeNode,
} from '../domain/session-tree'
import { askUrgencyTier, compareSummaryAsks, type AskUrgencyTier } from '../domain/ask-order'
import { withToolInWords } from '../domain/claude-tool-words'
import { consolidateDegraded, type DegradedSource, type ScopedDegradedSource } from './degraded'
import { repeatedFindings, type SameFindings } from './same-findings'
import { settledAsk, settledFinding, type SettledRow } from './scoped-settled'
import { sessionShortName } from './session-short-name'

/** Globally unique key (`${sessionKey}/${rowId}`) for cross-session view reconciliation and motion. */
type ScopedRowKey = string

export function scopedRowKey(sessionKey: SessionKey, rowId: string): ScopedRowKey {
  return `${sessionKey}/${rowId}`
}

export type ScopedAskRow = {
  key: ScopedRowKey
  sessionKey: SessionKey
  sessionName: string
  shortName: string
  parentName: string | null
  lineage: readonly string[]
  lineageKeys?: readonly SessionKey[]
  host: string
  /**
   * The session's agent, named only on a page whose sessions run more than one agent. Null for a permission,
   * whose title names it.
   */
  shownAgent: string | null
  /** The session's goal, or null for a permission, whose title says what it is for. */
  goal: string | null
  tier: AskUrgencyTier
  ask: SummaryAsk
  canFocus: boolean
  autoExpand: boolean
  remoteActions?: readonly string[]
  /** Set on a row of `settled.asks`. */
  settled?: SettledRow
}

export type ScopedFindingRow = {
  key: ScopedRowKey
  sessionKey: SessionKey
  sessionName: string
  shortName: string
  lineage: readonly string[]
  lineageKeys?: readonly SessionKey[]
  host: string
  /** The session's agent, named only on a page whose sessions run more than one agent. */
  shownAgent: string | null
  finding: SummaryFinding
  remoteActions?: readonly string[]
  /** Set on a row of `settled.findings`. */
  settled?: SettledRow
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
  /** The session's agent, named only on a page whose sessions run more than one agent. */
  shownAgent: string | null
  host: string
  /** Its folder. */
  project: string | null
  repo: string | null
  /** The steps of its goal. Empty while it has none, or when an older Inbox wrote its summary. */
  steps: readonly SummaryStep[]
  /** When its summary was last written. */
  writtenAt: number
  depth: number
  role: SessionSummary['role']
  state: SessionState
  /** Whether its agent works on a turn now. It can work past a question, but not past a permission prompt or a dialog. */
  isWorking: boolean
  goal: string | null
  head: SessionSummary['head']
  orphanedUnder: OrphanProvenance | null
  isUnread: boolean
  delegates: readonly SummaryDelegate[]
  hasCoordinatorLabel?: true
  asks: readonly ScopedAskRow[]
  children: ScopedStatusNode[]
}

/** A terminal as Herdr lists it now. It needs no saved session file, and says more than a client can publish. */
export type LiveTerminal = {
  address: string
  host: string
  /** What the Status of the session that started it calls it, from `delegateRef`. */
  ref: string
  sessionKey: SessionKey | null
  /** The id of the Space Herdr shows it in, or null when it names none. */
  space: string | null
  /** Its agent waits on the person. */
  isBlocked: boolean
  /** When its agent last changed state, or null when Herdr does not say. */
  stateSince: number | null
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
  degradedSources: ScopedDegradedSource[]
  /** Sessions in the scope that the look knows of but has not read yet. */
  unreadSessions: number
  /** Every terminal Herdr lists, whatever the scope. Empty from a host that has no such list. */
  terminals: readonly LiveTerminal[]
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
  /** The rows a press settled that keep their place for now. They wait on nobody, so no list or count above has them. */
  settled: { asks: ScopedAskRow[]; findings: ScopedFindingRow[] }
  chips: ScopeChip[]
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

function isWorking({ state, isTurnRunning, asks }: SessionSummary): boolean {
  const isHeldByPrompt = asks.some(ask => ask.kind === 'permission' || ask.kind === 'dialog')
  return state === 'running' || (state === 'waiting' && isTurnRunning && !isHeldByPrompt)
}

/**
 * Projects a platform-agnostic `SessionSummary[]` list and target `Scope` into a 4-facet `ScopedView`.
 * Guarantees unique row keys (`sessionKey/rowId`), preserves `marksChildStatusSeen = false` in multi-session
 * scopes, suppresses false empty states while any source is degraded, deduplicates PRs by branch owner,
 * and orders Mobile asks deterministically across Urgency Tiers 1 -> 2 -> 3.
 */
export function buildScopedView(
  input: {
    summaries: readonly SessionSummary[]
    scope: Scope
    degradedSources?: readonly DegradedSource[]
    unreadSessionKeys?: readonly SessionKey[]
    terminals?: readonly LiveTerminal[]
    mode?: 'desktop' | 'mobile'
    focusedSessionKey?: SessionKey | null
    settled?: ReadonlyMap<SessionKey, readonly SettledRow[]>
    /** The findings known to name the same fault, which a page of several sessions shows once. */
    sameFindings?: SameFindings
    /** The sessions that list no rows since their saved inbox is missing or was not read. */
    readFailedKeys?: readonly SessionKey[]
  },
  fullTree = buildSessionTree(input.summaries),
): ScopedView {
  const mode = input.mode ?? 'desktop'
  const unreadKeys = new Set(input.unreadSessionKeys)
  const inScope = resolveScope(fullTree, input.scope)
  const isMultiSession = input.scope.kind !== 'session'
  const degradedKeys = (input.degradedSources ?? []).flatMap(d => d.affectedSessionKeys)
  const uncertain = [...degradedKeys, ...(input.readFailedKeys ?? [])]
  const known = { tree: fullTree, unread: input.unreadSessionKeys ?? [], uncertain }
  const isRepeated = repeatedFindings(isMultiSession ? (input.sameFindings ?? []) : [], inScope, known)
  const drawnAgents = inScope.filter(s => s.state !== 'ended').map(s => agentName(s.agent)?.toLowerCase())
  const agentsInScope = new Set(drawnAgents.filter(Boolean))
  const shownAgent = (agent: string) => (agentsInScope.size > 1 ? agentName(agent) : null)

  const lineages = new Map<SessionKey, { names: string[]; keys: SessionKey[] }>()
  for (const node of fullTree.byKey.values()) {
    const names: string[] = []
    const keys: SessionKey[] = []
    const seen = new Set<SessionKey>([node.summary.sessionKey])
    let cur = node.parentKey
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const pNode = fullTree.byKey.get(cur)
      if (!pNode) break
      names.push(pNode.summary.name)
      keys.push(pNode.summary.sessionKey)
      cur = pNode.parentKey
    }
    lineages.set(node.summary.sessionKey, { names: names.reverse(), keys: keys.reverse() })
  }

  const rawAsks: ScopedAskRow[] = []
  const findings: ScopedFindingRow[] = []
  const settled: ScopedView['settled'] = { asks: [], findings: [] }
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

  const inWords = (s: SessionSummary, ask: SummaryAsk): SummaryAsk =>
    ask.kind === 'permission' ? { ...ask, title: withToolInWords(ask.title, agentName(s.agent) ?? 'the agent') } : ask

  const toScopedAsk = (s: SessionSummary, ask: SummaryAsk): ScopedAskRow => {
    const lin = lineages.get(s.sessionKey)
    const lineage = lin?.names ?? []
    const isPermission = ask.kind === 'permission'
    return {
      key: scopedRowKey(s.sessionKey, ask.id),
      sessionKey: s.sessionKey,
      sessionName: s.name,
      shortName: sessionShortName(s.name, s.head),
      parentName: lineage.at(-1) ?? null,
      lineage,
      lineageKeys: lin?.keys ?? [],
      host: s.host,
      shownAgent: isPermission ? null : shownAgent(s.agent),
      goal: isPermission ? null : s.goal,
      tier: askUrgencyTier(ask),
      ask: inWords(s, ask),
      canFocus: s.capabilities.canFocus,
      autoExpand: false,
      remoteActions: s.capabilities.remoteActions,
    }
  }

  const toScopedFinding = (s: SessionSummary, finding: SummaryFinding): ScopedFindingRow => {
    const lin = lineages.get(s.sessionKey)
    return {
      key: scopedRowKey(s.sessionKey, finding.id),
      sessionKey: s.sessionKey,
      sessionName: s.name,
      shortName: sessionShortName(s.name, s.head),
      lineage: lin?.names ?? [],
      lineageKeys: lin?.keys ?? [],
      host: s.host,
      shownAgent: shownAgent(s.agent),
      finding,
      remoteActions: s.capabilities.remoteActions,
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
      const isOwnPage = input.scope.kind === 'fleet' && input.scope.rootKey === s.sessionKey
      const isLeftOut = ({ id, at }: SummaryFinding) => !isOwnPage && isRepeated({ sessionKey: s.sessionKey, id, at })
      for (const finding of s.findings) if (!isLeftOut(finding)) findings.push(toScopedFinding(s, finding))
      const openIds = new Set([...s.asks, ...s.findings].map(r => r.id))
      for (const r of input.settled?.get(s.sessionKey) ?? []) {
        if (openIds.has(r.row.id)) continue
        if (r.row.type === 'finding') {
          const finding = settledFinding(r.row)
          if (!isLeftOut(finding)) settled.findings.push({ ...toScopedFinding(s, finding), settled: r })
        } else settled.asks.push({ ...toScopedAsk(s, settledAsk(r.row)), settled: r })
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
    shownAgent: shownAgent(node.summary.agent),
    host: node.summary.host,
    project: node.summary.project,
    repo: node.summary.repo ?? null,
    steps: node.summary.steps ?? [],
    writtenAt: node.summary.writtenAt,
    depth,
    role: node.summary.role,
    state: node.summary.state,
    isWorking: isWorking(node.summary),
    goal: node.summary.goal,
    head: node.summary.head,
    orphanedUnder: node.orphanedUnder,
    isUnread: unreadKeys.has(node.summary.sessionKey),
    delegates: node.summary.delegates,
    hasCoordinatorLabel: node.summary.hasCoordinatorLabel,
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

  const asked = new Set(asks.flatMap(row => row.ask.pr?.refs ?? []))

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
    terminals: input.terminals ?? [],
    counts: {
      asks: asks.length,
      findings: findings.length,
      prs: prs.filter(row => !asked.has(row.pr.ref)).length,
      sessions: activeSessions,
      running,
      waiting,
    },
    elsewhereAsks,
    status: { nodes: statusNodes },
    asks,
    findings,
    prs,
    settled,
    chips,
  }
}

function isDefaultHost(host: string, localHost?: string | null): boolean {
  const h = host.trim().toLowerCase()
  if (!h || h === 'local' || h === 'localhost') return true
  const lh = localHost?.trim().toLowerCase()
  return Boolean(lh && h === lh)
}

/** The agent's name, or null when the session names none, as a placeholder such as "Unknown agent" says. */
function agentName(agent: string): string | null {
  const name = agent.trim()
  const lower = name.toLowerCase()
  return name && lower !== 'agent' && lower !== 'unknown agent' ? name : null
}

/** The row's agent, when the page names it, and its host, when it is not this machine. */
export function scopedRowOrigin(host: string, shownAgent: string | null, localHost?: string | null): string | null {
  const parts: string[] = []
  if (shownAgent) parts.push(shownAgent)
  if (host && !isDefaultHost(host, localHost)) parts.push(host.trim())
  return parts.length > 0 ? parts.join(' · ') : null
}

/** A status node's session name, with its agent when the page names it and its host when it is not this machine. */
export function scopedNodeTitle(node: ScopedStatusNode, scope?: Scope, localHost?: string | null): string {
  const name = sessionDisplayName(node.sessionName)
  if (scope?.kind === 'session') return name
  const origin = scopedRowOrigin(node.host, node.shownAgent, localHost)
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
