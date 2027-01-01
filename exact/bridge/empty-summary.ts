import type { SessionKey, SessionRole, SessionState, SessionSummary } from '../../core/domain/session-tree'

/** The summary of a session whose rows are not known: it names the session and its state, and lists nothing. */
export function emptyFederatedSummary(o: {
  sessionKey: SessionKey
  sessionId: string
  provider: SessionSummary['provider']
  client: string
  host: string
  name: string
  agent: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  state: SessionState
  reason: string
  now: number
}): SessionSummary {
  return {
    format: 1,
    sessionKey: o.sessionKey,
    sessionId: o.sessionId,
    provider: o.provider,
    client: o.client,
    host: o.host,
    name: o.name,
    project: null,
    agent: o.agent,
    role: o.role ?? 'standalone',
    explicitParentKey: o.explicitParentKey,
    nativeParentKey: o.nativeParentKey,
    state: o.state,
    writtenAt: o.now,
    pid: null,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: o.state === 'unreachable' ? o.now : null,
    unreachableWhy: o.state === 'unreachable' ? o.reason || 'Host unreachable' : null,
    capabilities: { canFocus: false, remoteActions: [] },
  }
}
