import { drawableText } from './text'

/** Globally unique session identifier across hosts and providers. */
export type SessionKey = string

export type SessionRole = 'standalone' | 'coordinator' | 'delegate'

export type SessionMode = 'supervisor' | 'coordinator' | 'subordinate' | 'delegate' | 'isolated'

export type SessionState = 'running' | 'waiting' | 'idle' | 'stopped' | 'ended' | 'unreachable'

export type AskUrgencyTier = 1 | 2 | 3

export type SummaryRowFeedback = {
  text: string
  tone?: string | null
  isExplaining?: boolean
  explained?: boolean
}

export type SummaryAsk = {
  id: string
  kind: 'stop' | 'permission' | 'dialog' | 'question' | 'task'
  title: string
  /** The command a permission is for, when the title does not quote it. Absent on other asks and from an older summary. */
  command?: string
  context: string | null
  options: readonly string[]
  /** What each option does, by option, for those with a note. Absent when none has one, and from an older summary. */
  optionDescriptions?: Readonly<Record<string, string>>
  rec: string | null
  recReason: string | null
  isDesignChoice: boolean
  desktopOnly: boolean
  at: number
  holdsUp: readonly string[]
  actions: readonly string[]
  rowVersion?: string | null
  feedback?: SummaryRowFeedback | null
  /** A stop's kind, which says whether Resume can continue past it. Absent on other asks and from an older summary. */
  stopKind?: 'sign-in' | 'billing' | 'usage-limit' | 'api-error'
  /**
   * The last Resume pressed for a stop since it stopped: when, why its message could not be sent, or null, and whether
   * its host gave up waiting to see the message arrive.
   */
  lastResume?: { at: number; failure: string | null; isUnconfirmed?: true } | null
}

export type SummaryFinding = {
  id: string
  kind: 'issue' | 'opportunity'
  title: string
  detail: string | null
  path: string | null
  at: number
  rowVersion?: string | null
  feedback?: SummaryRowFeedback | null
}

export type SummaryHandedOff = Pick<SummaryAsk, 'title' | 'at'> & { kind: 'question' | 'task' | 'finding' }

export type SummaryPr = {
  ref: string
  number: number
  title: string
  status: string
  tone: 'warning' | 'error' | 'notice'
  isBranchOwner: boolean
  updatedAt: number
  actions: readonly string[]
  headSha: string | null
  /** The PR's own page, as its forge gave it. Absent from a summary written before the inbox sent it. */
  url?: string
  /** Whether it waits on the person, by the rule the PRs tab counts by. Absent from an earlier build's summary. */
  needsYou?: boolean
}

export type SummaryDelegate = {
  name: string
  status: 'working' | 'blocked' | 'finished'
  summary: string | null
  /** The helper's id in its session's Status, which the `ref` of its `LiveTerminal` equals. */
  ref?: string
}

export type LocalPressOutcome = {
  outcome: 'applied' | 'stale' | 'refused' | 'expired'
  at: number
  reason?: string | null
}

/**
 * Compact session snapshot (~750 B typical JSON) returned by `SessionProvider.list()`. Other programs read the fields
 * that `docs/for-other-tools.md` lists.
 */
export type SessionSummary = {
  format: 1
  sessionKey: SessionKey
  sessionId: string
  provider: string
  client: string
  host: string
  name: string
  project: string | null
  agent: string
  role: SessionRole
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  state: SessionState
  writtenAt: number
  pid: number | null
  goal: string | null
  head: { title: string; description: string | null } | null
  isTurnRunning: boolean
  isStopped: boolean
  stopReason: string | null
  counts: { needsYou: number; findings: number; prs: number }
  asks: readonly SummaryAsk[]
  findings: readonly SummaryFinding[]
  /** Absent from an earlier build's summary. */
  handedOff?: readonly SummaryHandedOff[]
  prs: readonly SummaryPr[]
  delegates: readonly SummaryDelegate[]
  /** The session carries the coordinator label. `role` also says coordinator for one that only ran a helper. */
  hasCoordinatorLabel?: true
  unreachableSince: number | null
  unreachableWhy: string | null
  capabilities: { canFocus: boolean; remoteActions: readonly string[] }
  pressOutcomes?: Readonly<Record<string, LocalPressOutcome>>
}

export type Scope =
  { kind: 'all' } | { kind: 'fleet'; rootKey: SessionKey } | { kind: 'session'; sessionKey: SessionKey }

type OrphanReason = 'missing' | 'unreachable' | 'ended' | 'cycle'

export type OrphanProvenance = {
  key: SessionKey
  name: string
  reason: OrphanReason
}

export type TreeNode = {
  summary: SessionSummary
  parentKey: SessionKey | null
  orphanedUnder: OrphanProvenance | null
  children: TreeNode[]
}

export type SessionTree = {
  roots: TreeNode[]
  byKey: ReadonlyMap<SessionKey, TreeNode>
  fleets: TreeNode[]
}

/** Builds a canonical platform-agnostic `SessionKey` from provider, host, and session id. */
export function sessionKeyOf(provider: string, host: string, sessionId: string): SessionKey {
  return `${provider}:${host}:${sessionId}`
}

/** Serializes a `Scope` into a stable transport string (`scope:all`, `scope:fleet:<key>`, `scope:session:<key>`). */
export function scopeKeyOf(scope: Scope): string {
  if (scope.kind === 'all') return 'scope:all'
  if (scope.kind === 'fleet') return `scope:fleet:${scope.rootKey}`
  return `scope:session:${scope.sessionKey}`
}

/** Parses a transport scope string back into a `Scope`, or null when malformed. */
export function parseScopeKey(raw: string): Scope | null {
  if (raw === 'scope:all') return { kind: 'all' }
  if (raw.startsWith('scope:fleet:')) {
    const rootKey = raw.slice('scope:fleet:'.length)
    return rootKey ? { kind: 'fleet', rootKey } : null
  }
  if (raw.startsWith('scope:session:')) {
    const sessionKey = raw.slice('scope:session:'.length)
    return sessionKey ? { kind: 'session', sessionKey } : null
  }
  return null
}

const LEADING_STATUS_GLYPHS = /^[\s\u2800-\u28ff\uFE0E\uFE0F✳✦✧✱✲✴✵✶✷✸✹●○◌◎◐◑◒◓◔◕⏳🔄•·◦]+/u
/** An agent's name set off at the end of a session's name, as "· Claude" or "(Codex)". */
const TRAILING_AGENT_SUFFIX = /\s+(?:[-–—·]\s+|\()(?:Claude(?:\s+Code)?|Codex)\)?$/i
const TRAILING_COORD_SESSION = /\s+coordinator\s+session$/i

/** True when `node` or any descendant is not in `'ended'` state. */
export function hasLiveSession(node: TreeNode): boolean {
  if (node.summary.state !== 'ended') return true
  return node.children.some(hasLiveSession)
}

/** True when `node` has a live non-delegate descendant (a child coordinator or adopted peer session). */
export function hasLiveNonDelegateChild(node: TreeNode): boolean {
  return node.children.some(
    child => (child.summary.state !== 'ended' && child.summary.role !== 'delegate') || hasLiveNonDelegateChild(child),
  )
}

/** Live ancestors of `sessionKey` in root-first order (empty when `sessionKey` is missing or a root). */
export function liveAncestorsOf(tree: SessionTree, sessionKey: SessionKey | null): TreeNode[] {
  if (!sessionKey) return []
  const start = tree.byKey.get(sessionKey)
  if (!start) return []
  const out: TreeNode[] = []
  const seen = new Set<SessionKey>([sessionKey])
  let cur = start.parentKey
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const parent = tree.byKey.get(cur)
    if (!parent) break
    if (parent.summary.state !== 'ended') out.push(parent)
    cur = parent.parentKey
  }
  out.reverse()
  return out
}

export function sessionModeOf(tree: SessionTree, sessionKey: SessionKey | null): SessionMode {
  if (!sessionKey) return 'isolated'
  const node = tree.byKey.get(sessionKey)
  if (!node) return 'isolated'
  if (liveAncestorsOf(tree, sessionKey).length > 0) {
    return node.summary.role === 'delegate' ? 'delegate' : 'subordinate'
  }
  if (hasLiveNonDelegateChild(node)) return 'supervisor'
  if (node.children.some(hasLiveSession) || node.summary.role === 'coordinator') return 'coordinator'
  return 'isolated'
}

function cleanDisplayCandidate(raw: string | null | undefined): string {
  if (!raw) return ''
  let text = drawableText(raw).replace(LEADING_STATUS_GLYPHS, '').replace(/\s+/g, ' ').trim()
  const withoutAgent = text.replace(TRAILING_AGENT_SUFFIX, '').trim()
  if (withoutAgent) text = withoutAgent
  const withoutCoordSession = text.replace(TRAILING_COORD_SESSION, '').trim()
  if (withoutCoordSession) text = withoutCoordSession
  return text
}

const GENERIC_TAB_NAMES = new Set([
  'zsh',
  'bash',
  'sh',
  'fish',
  'nu',
  'claude',
  'claude code',
  'claude-code',
  'codex',
  'omp',
  'agy',
  'antigravity',
])

function explicitTabCandidate(
  tabName: string | null | undefined,
  where: string | null | undefined,
  programName: string | null | undefined,
): string {
  const direct = tabName === undefined ? undefined : (tabName ?? '')
  const raw = direct !== undefined ? direct : where?.includes(' / ') ? where.split(' / ').slice(1).join(' / ') : ''
  const cleaned = cleanDisplayCandidate(raw)
  if (!cleaned || /^\d+$/.test(cleaned)) return ''
  const lower = cleaned.toLowerCase()
  if (GENERIC_TAB_NAMES.has(lower)) return ''
  if (programName) {
    const rawNorm = drawableText(raw).replace(/\s+/g, ' ').trim().toLowerCase()
    const progNorm = drawableText(programName).replace(/\s+/g, ' ').trim().toLowerCase()
    const progClean = cleanDisplayCandidate(programName).toLowerCase()
    if (lower === progClean || rawNorm === progNorm) return ''
  }
  return cleaned
}

/** Cleans terminal status glyphs and redundant agent/session suffixes for display. */
export function sessionDisplayName(raw: string | null | undefined, fallback?: string | null): string {
  const cleaned = cleanDisplayCandidate(raw)
  if (cleaned) return cleaned
  const cleanedFallback = cleanDisplayCandidate(fallback)
  return cleanedFallback || 'Session'
}

/** A home folder on macOS, Linux or Windows, whose name is its owner's. */
const HOME_FOLDER = /^(([a-z]:)?[/\\](users|home)[/\\][^/\\]+|\/root)[/\\]*$/i

/** What a session goes by when nothing names it: its folder, or its agent when it runs in the home folder or none. */
export function untitledSessionName(folder: string | null | undefined, agent: string): string {
  if (!folder || HOME_FOLDER.test(folder)) return agent
  return folder.split(/[/\\]/).findLast(part => part !== '') ?? agent
}

/**
 * A session's name under one that runs it, without that one's name before brackets: "inbox [0.11.0 live pass]" under
 * "inbox" reads "0.11.0 live pass". `above` names the sessions it sits under.
 */
export function nameUnderSession(name: string, above: readonly string[]): string {
  const [, session, own] = name.match(/^(.+?)\s*\[(.+)\]$/) ?? []
  const isNamedAfterOne = above.some(a => a.toLowerCase() === session?.toLowerCase())

  return own?.trim() && isNamedAfterOne ? own.trim() : name
}

/**
 * Resolves a Herdr session display name cleanly without user-specific assumptions:
 * `inbox.title` label -> explicitly named single-session tab -> terminal title -> name / fallback.
 */
export function herdrSessionTitle(opts: {
  explicitTitle?: string | null
  tabName?: string | null
  where?: string | null
  title?: string | null
  name?: string | null
  programName?: string | null
  sharedTab?: boolean
  fallback?: string | null
}): string {
  const explicit = cleanDisplayCandidate(opts.explicitTitle)
  if (explicit) return explicit
  if (!opts.sharedTab) {
    const tab = explicitTabCandidate(opts.tabName, opts.where, opts.programName)
    if (tab) return tab
  }
  const title = cleanDisplayCandidate(opts.title)
  if (title) return title
  return sessionDisplayName(opts.name, opts.fallback)
}

/** Normalizes explicit role labels (`meta-coordinator` maps to `coordinator`). */
function normalizeSessionRole(raw: string | undefined): SessionRole | null {
  const role = raw?.trim()
  if (role === 'meta-coordinator') return 'coordinator'
  if (role === 'standalone' || role === 'coordinator' || role === 'delegate') return role
  return null
}

/**
 * A terminal's role. A coordinator label wins. Otherwise a terminal that names a parent or a domain sends its asks to
 * that coordinator, so it is a delegate in the session tree as in routing, whatever other role its label gives.
 */
export function inferTerminalRole(opts: {
  explicitRole?: string | null
  namesParent: boolean
  hasTask?: boolean
}): SessionRole | null {
  const explicit = normalizeSessionRole(opts.explicitRole ?? undefined)
  if (explicit === 'coordinator') return explicit
  if (opts.namesParent) return 'delegate'
  return explicit ?? (opts.hasTask ? 'delegate' : null)
}

/** Reads explicit cross-platform topology overrides from `INBOX_PARENT` and `INBOX_ROLE`. */
export function topologyFromEnv(env: Readonly<Record<string, string | undefined>>): {
  explicitParentKey: string | null
  role: SessionRole | null
} {
  const rawParent = env.INBOX_PARENT?.trim() ?? ''
  return {
    explicitParentKey: rawParent.length > 0 && !/[\u0000-\u001f]/.test(rawParent) ? rawParent : null,
    role: normalizeSessionRole(env.INBOX_ROLE),
  }
}

/** Tier 1 = stops/permissions/dialogs; Tier 3 = design choices & desktop-only tasks; Tier 2 = quick asks & tasks. */
export function askUrgencyTier(ask: SummaryAsk): AskUrgencyTier {
  if (ask.kind === 'stop' || ask.kind === 'permission' || ask.kind === 'dialog') return 1
  if (ask.isDesignChoice || ask.desktopOnly) return 3
  return 2
}

/** Deterministic comparator for asks in `desktop` or `mobile` triage order. */
export function compareSummaryAsks(
  a: { sessionKey: SessionKey; ask: SummaryAsk },
  b: { sessionKey: SessionKey; ask: SummaryAsk },
  mode: 'desktop' | 'mobile',
): number {
  if (mode === 'mobile') {
    const tierDiff = askUrgencyTier(a.ask) - askUrgencyTier(b.ask)
    if (tierDiff !== 0) return tierDiff
  }
  if (a.ask.at !== b.ask.at) return a.ask.at - b.ask.at
  return a.sessionKey.localeCompare(b.sessionKey) || a.ask.id.localeCompare(b.ask.id)
}

function rawParentOf(summary: SessionSummary): SessionKey | null {
  const parent = summary.explicitParentKey ?? summary.nativeParentKey
  return parent && parent !== summary.sessionKey ? parent : null
}

function siblingOrder(a: TreeNode, b: TreeNode): number {
  const rank = (s: SessionSummary) => {
    if (s.state === 'ended') return 4
    if (s.state === 'unreachable') return 3
    if (s.asks.length > 0 || s.state === 'waiting' || s.state === 'stopped') return 0
    if (s.state === 'running' || s.isTurnRunning) return 1
    return 2
  }
  const rankDiff = rank(a.summary) - rank(b.summary)
  if (rankDiff !== 0) return rankDiff
  const roleDiff = (a.summary.role === 'coordinator' ? 0 : 1) - (b.summary.role === 'coordinator' ? 0 : 1)
  if (roleDiff !== 0) return roleDiff
  if (b.summary.writtenAt !== a.summary.writtenAt) return b.summary.writtenAt - a.summary.writtenAt
  return a.summary.name.localeCompare(b.summary.name) || a.summary.sessionKey.localeCompare(b.summary.sessionKey)
}

function sortSubtree(node: TreeNode): void {
  node.children.sort(siblingOrder)
  for (const child of node.children) sortSubtree(child)
}

function isLiveState(state: SessionState): boolean {
  return state === 'running' || state === 'waiting' || state === 'idle' || state === 'stopped'
}

/**
 * Builds a deterministic, cycle-safe, orphan-promoting forest of sessions.
 * Parent links resolve as `explicitParentKey ?? nativeParentKey`. Missing, ended,
 * or unreachable parents promote live children to roots with provenance preserved.
 */
export function buildSessionTree(summaries: readonly SessionSummary[]): SessionTree {
  const byKey = new Map<SessionKey, TreeNode>()
  const bySessionId = new Map<string, SessionKey[]>()
  for (const summary of summaries) {
    byKey.set(summary.sessionKey, {
      summary,
      parentKey: rawParentOf(summary),
      orphanedUnder: null,
      children: [],
    })
    const keys = bySessionId.get(summary.sessionId)
    if (keys) keys.push(summary.sessionKey)
    else bySessionId.set(summary.sessionId, [summary.sessionKey])
  }

  const resolveParentKey = (raw: SessionKey | null, selfKey: SessionKey): SessionKey | null => {
    if (!raw || raw === selfKey) return null
    if (byKey.has(raw)) return raw
    const parts = raw.split(':')
    const candidate = parts.length >= 3 ? parts.slice(2).join(':') : raw
    const matches = (bySessionId.get(candidate) ?? []).filter(k => k !== selfKey)
    return matches.length === 1 ? matches[0]! : raw
  }

  for (const node of byKey.values()) {
    node.parentKey = resolveParentKey(node.parentKey, node.summary.sessionKey)
  }

  const visited = new Set<SessionKey>()
  for (const start of [...byKey.keys()].sort()) {
    if (visited.has(start)) continue
    const path: SessionKey[] = []
    const inPath = new Set<SessionKey>()
    let cursor: SessionKey | null = start
    while (cursor !== null && byKey.has(cursor) && !visited.has(cursor)) {
      if (inPath.has(cursor)) {
        const breakerKey = path[path.length - 1]
        const breaker = breakerKey ? byKey.get(breakerKey) : undefined
        const cycleTarget = byKey.get(cursor)
        if (breaker) {
          breaker.orphanedUnder = {
            key: cursor,
            name: cycleTarget?.summary.name ?? cursor,
            reason: 'cycle',
          }
          breaker.parentKey = null
        }
        break
      }
      path.push(cursor)
      inPath.add(cursor)
      cursor = byKey.get(cursor)!.parentKey
    }
    for (const key of path) visited.add(key)
  }

  const originalParentByKey = new Map<SessionKey, SessionKey | null>()
  for (const [k, node] of byKey) originalParentByKey.set(k, node.parentKey)

  const roots: TreeNode[] = []
  for (const node of byKey.values()) {
    const pKey = node.parentKey
    if (pKey === null) {
      roots.push(node)
      continue
    }
    const parent = byKey.get(pKey)
    if (!parent) {
      node.orphanedUnder = { key: pKey, name: pKey.split(/[:/]/).pop() ?? pKey, reason: 'missing' }
      node.parentKey = null
      roots.push(node)
      continue
    }
    const childLive = isLiveState(node.summary.state)
    if (childLive && (parent.summary.state === 'unreachable' || parent.summary.state === 'ended')) {
      node.orphanedUnder = {
        key: pKey,
        name: parent.summary.name,
        reason: parent.summary.state === 'unreachable' ? 'unreachable' : 'ended',
      }
      let ancestorKey = originalParentByKey.get(pKey) ?? null
      const seen = new Set<SessionKey>([node.summary.sessionKey, pKey])
      let liveAncestor: TreeNode | undefined
      while (ancestorKey && !seen.has(ancestorKey)) {
        seen.add(ancestorKey)
        const candidate = byKey.get(ancestorKey)
        if (!candidate) break
        if (isLiveState(candidate.summary.state)) {
          liveAncestor = candidate
          break
        }
        ancestorKey = originalParentByKey.get(ancestorKey) ?? null
      }
      if (liveAncestor) {
        node.parentKey = liveAncestor.summary.sessionKey
        liveAncestor.children.push(node)
      } else {
        node.parentKey = null
        roots.push(node)
      }
      continue
    }
    parent.children.push(node)
  }

  roots.sort(siblingOrder)
  for (const root of roots) sortSubtree(root)

  const fleets = roots.filter(r => r.children.some(hasLiveSession))
  return { roots, byKey, fleets }
}

function collectPreorder(node: TreeNode, out: SessionSummary[]): void {
  out.push(node.summary)
  for (const child of node.children) collectPreorder(child, out)
}

/** Resolves all `SessionSummary` entries belonging to `scope` in deterministic tree preorder. */
export function resolveScope(tree: SessionTree, scope: Scope): SessionSummary[] {
  const out: SessionSummary[] = []
  if (scope.kind === 'all') {
    for (const root of tree.roots) collectPreorder(root, out)
    return out
  }
  if (scope.kind === 'fleet') {
    const root = tree.byKey.get(scope.rootKey)
    if (root) collectPreorder(root, out)
    return out
  }
  const single = tree.byKey.get(scope.sessionKey)
  if (single) out.push(single.summary)
  return out
}
