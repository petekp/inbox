import type { Scope, SessionKey, SessionTree, TreeNode } from '../domain/session-tree'

export type ScopeChip = {
  id: string
  scope: Scope
  label: string
  active: boolean
  asks: number
  sessions: number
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

/** The scopes a look can show: all sessions, each coordinator's, and the one it follows. */
export function scopeChips(tree: SessionTree, scope: Scope, focusedSessionKey: SessionKey | null): ScopeChip[] {
  let totalAsks = 0
  let totalActiveSessions = 0
  for (const { summary: s } of tree.byKey.values()) {
    if (s.state === 'ended') continue
    totalActiveSessions++
    totalAsks += s.asks.length
  }

  const chips: ScopeChip[] = [
    {
      id: 'all',
      scope: { kind: 'all' },
      label: 'All',
      active: scope.kind === 'all',
      asks: totalAsks,
      sessions: totalActiveSessions,
    },
  ]

  for (const fleetRoot of tree.fleets) {
    const fleetScope: Scope = { kind: 'fleet', rootKey: fleetRoot.summary.sessionKey }
    const sub = countSubtreeAsks(fleetRoot)
    chips.push({
      id: `fleet:${fleetRoot.summary.sessionKey}`,
      scope: fleetScope,
      label: `Fleet: ${fleetRoot.summary.name}`,
      active: isSameScope(scope, fleetScope),
      asks: sub.asks,
      sessions: sub.sessions,
    })
  }

  const focusedKey = scope.kind === 'session' ? scope.sessionKey : focusedSessionKey
  if (focusedKey) {
    const node = tree.byKey.get(focusedKey)
    const sessionScope: Scope = { kind: 'session', sessionKey: focusedKey }
    chips.push({
      id: `session:${focusedKey}`,
      scope: sessionScope,
      label: node ? `Follow: ${node.summary.name}` : 'Follow',
      active: isSameScope(scope, sessionScope),
      asks: node && node.summary.state !== 'ended' ? node.summary.asks.length : 0,
      sessions: node && node.summary.state !== 'ended' ? 1 : 0,
    })
  }

  return chips
}
