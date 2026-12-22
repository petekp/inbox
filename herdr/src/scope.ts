import {
  buildSessionTree,
  liveAncestorsOf,
  parseScopeKey,
  sessionDisplayName,
  sessionModeOf,
  type Scope,
  type SessionKey,
  type SessionMode,
  type SessionSummary,
  type TreeNode,
} from '../../core/domain/session-tree'
import type { HerdrProvider } from './herdr-provider'
import { buildScopedView, type ScopedView } from '../../core/view/scoped-view'

export type PaneScope = { kind: 'follow' } | { kind: 'all' } | { kind: 'fleet'; rootKey: SessionKey }

type FooterAncestor = {
  sessionKey: SessionKey
  name: string
  terminal: string | null
}

export type FooterSummary = {
  mode: SessionMode | 'plain'
  ancestors: FooterAncestor[]
  showSessionTab: boolean
  sessionAsks: number
  isSessionActive: boolean
  groupRootKey: SessionKey | null
  groupTitle: string | null
  groupAsks: number
  isGroupActive: boolean
  showAllTab: boolean
  allAsks: number
  isAllActive: boolean
  elsewhereAsks: number
  exitAllLabel: string | null
  isDefaultGroup: boolean
}

/** Reads `{ scope: 'all' | 'fleet:<rootKey>' }` from Herdr pane props, defaulting to `follow`. */
export function initialPaneScope(paneProps: unknown): PaneScope {
  if (!paneProps || typeof paneProps !== 'object' || Array.isArray(paneProps)) return { kind: 'follow' }
  const raw = (paneProps as Record<string, unknown>).scope
  if (raw === 'all') return { kind: 'all' }
  if (typeof raw === 'string') {
    const parsed = parseScopeKey(raw.startsWith('scope:') ? raw : `scope:${raw}`)
    if (parsed?.kind === 'fleet') return { kind: 'fleet', rootKey: parsed.rootKey }
    if (parsed?.kind === 'all') return { kind: 'all' }
  }
  return { kind: 'follow' }
}

export function isPinnedScope(scope: PaneScope): boolean {
  return scope.kind !== 'follow'
}

function toCoreScope(scope: PaneScope, focusedKey: SessionKey | null): Scope {
  if (scope.kind === 'all') return { kind: 'all' }
  if (scope.kind === 'fleet') return { kind: 'fleet', rootKey: scope.rootKey }
  return { kind: 'session', sessionKey: focusedKey ?? '' }
}

function subtreeAsks(node: TreeNode): number {
  let count = node.summary.state === 'ended' ? 0 : node.summary.asks.length
  for (const child of node.children) count += subtreeAsks(child)
  return count
}

function collectSubtreeKeys(node: TreeNode, into: Set<SessionKey>): void {
  into.add(node.summary.sessionKey)
  for (const child of node.children) collectSubtreeKeys(child, into)
}

export function footerSummaryOf(
  summaries: readonly SessionSummary[],
  view: ScopedView | null,
  scope: PaneScope,
  focusedKey: SessionKey | null,
  lookupTerminal?: (key: SessionKey) => string | undefined,
  opts?: { preferSingle?: boolean; holdSupervisor?: boolean },
  tree = buildSessionTree(summaries),
): FooterSummary {
  const focusedNode = focusedKey ? tree.byKey.get(focusedKey) : undefined
  const mode: SessionMode | 'plain' = focusedKey && focusedNode ? sessionModeOf(tree, focusedKey) : 'plain'
  const sessionAsks = focusedNode && focusedNode.summary.state !== 'ended' ? focusedNode.summary.asks.length : 0
  const preferSingle = Boolean(opts?.preferSingle)
  const isSupervisor = mode === 'supervisor' || Boolean(opts?.holdSupervisor)

  const ancestors = liveAncestorsOf(tree, focusedKey).map(({ summary }) => ({
    sessionKey: summary.sessionKey,
    name: sessionDisplayName(summary.name),
    terminal: lookupTerminal?.(summary.sessionKey) ?? null,
  }))

  if (scope.kind === 'follow' && !isSupervisor && ancestors.length > 0) {
    return {
      mode,
      ancestors,
      showSessionTab: false,
      sessionAsks,
      isSessionActive: true,
      groupRootKey: null,
      groupTitle: null,
      groupAsks: 0,
      isGroupActive: false,
      showAllTab: false,
      allAsks: 0,
      isAllActive: false,
      elsewhereAsks: 0,
      exitAllLabel: null,
      isDefaultGroup: false,
    }
  }

  const groupRootKey = scope.kind === 'fleet' ? scope.rootKey : isSupervisor ? focusedKey : null
  const groupNode = groupRootKey ? tree.byKey.get(groupRootKey) : undefined
  const groupTitle = groupNode ? sessionDisplayName(groupNode.summary.name) : null
  const groupAsks = groupNode ? subtreeAsks(groupNode) : scope.kind === 'fleet' ? (view?.counts.asks ?? 0) : 0
  const subtreeKeys = new Set<SessionKey>()
  if (groupNode) collectSubtreeKeys(groupNode, subtreeKeys)

  const liveSummaries = summaries.filter(s => s.state !== 'ended')
  const activeTotal = liveSummaries.length
  const totalLiveAsks = liveSummaries.reduce((sum, s) => sum + s.asks.length, 0)
  const otherLiveCount = groupNode ? liveSummaries.filter(s => !subtreeKeys.has(s.sessionKey)).length : activeTotal

  const isDefaultGroup = scope.kind === 'follow' && isSupervisor && !preferSingle
  const isPlain = focusedKey === null
  const exitAllLabel =
    scope.kind === 'all' && focusedNode && !isSupervisor ? `← ${sessionDisplayName(focusedNode.summary.name)}` : null

  const isAllTabAlone = exitAllLabel !== null
  const showAllTab =
    !isAllTabAlone &&
    (scope.kind === 'all' ||
      (isPlain && activeTotal > 0) ||
      ((scope.kind === 'fleet' || isSupervisor) && otherLiveCount > 0))
  const allAsks =
    view?.chips.find(c => c.scope.kind === 'all')?.asks ??
    (scope.kind === 'all' ? (view?.counts.asks ?? totalLiveAsks) : totalLiveAsks)

  const showSessionTab =
    scope.kind === 'fleet'
      ? focusedKey !== null && (focusedKey !== scope.rootKey || preferSingle)
      : isSupervisor && preferSingle

  const elsewhereAsks =
    scope.kind === 'follow' && !isSupervisor && !isPlain ? Math.max(0, totalLiveAsks - sessionAsks) : 0

  return {
    mode,
    ancestors: [],
    showSessionTab,
    sessionAsks,
    isSessionActive: scope.kind === 'follow' && !isDefaultGroup,
    groupRootKey,
    groupTitle,
    groupAsks,
    isGroupActive: scope.kind === 'fleet' || isDefaultGroup,
    showAllTab,
    allAsks,
    isAllActive: scope.kind === 'all',
    elsewhereAsks,
    exitAllLabel,
    isDefaultGroup,
  }
}

export function scopeView(
  provider: HerdrProvider,
  followedAddress: string | null,
  now: number,
  scope: PaneScope,
  preferSingleSession: ReadonlySet<SessionKey>,
  activeSupervisorKey: SessionKey | null,
  typing: boolean,
  sessionTyping: boolean,
) {
  const { summaries, degraded, unread } = provider.list(now)
  const tree = buildSessionTree(summaries)
  const focusedKey = provider.sessionKeyForTerminal(followedAddress)
  const isLiveSupervisor = sessionModeOf(tree, focusedKey) === 'supervisor'

  if (scope.kind === 'fleet' && scope.rootKey === focusedKey && !typing && !isLiveSupervisor) {
    scope = { kind: 'follow' }
  }

  const preferSingle = focusedKey !== null && (preferSingleSession.has(focusedKey) || sessionTyping)
  if (scope.kind === 'follow' && isLiveSupervisor && focusedKey && !preferSingle) {
    activeSupervisorKey = focusedKey
  }
  const holdSupervisor =
    scope.kind === 'follow' && typing && focusedKey !== null && activeSupervisorKey === focusedKey && !preferSingle
  if (!isLiveSupervisor && !holdSupervisor) activeSupervisorKey = null

  const coreScope: Scope =
    scope.kind === 'follow' && (isLiveSupervisor || holdSupervisor) && focusedKey && !preferSingle
      ? { kind: 'fleet', rootKey: focusedKey }
      : toCoreScope(scope, focusedKey)
  const isZoomed = coreScope.kind !== 'session'

  const scoped = buildScopedView(
    {
      summaries,
      scope: coreScope,
      degradedSources: degraded,
      unreadSessionKeys: unread,
      mode: 'desktop',
      focusedSessionKey: focusedKey,
    },
    tree,
  )
  const footer = footerSummaryOf(
    summaries,
    scoped,
    scope,
    focusedKey,
    key => provider.entryOf(key)?.terminal,
    { preferSingle, holdSupervisor },
    tree,
  )
  return { scoped, footer, focusedKey, coreScope, isZoomed, scope, activeSupervisorKey }
}
