import { sessionKeyOf, type SessionSummary, type SummaryAsk, type SummaryDelegate } from '../core/domain/session-tree'
import type { DegradedSource } from '../core/view/degraded'
import type { LiveTerminal } from '../core/view/scoped-view'

export const keyOf = (id: string) => sessionKeyOf('local', 'host-a', id)

export const ask = (id: string, at: number, kind: SummaryAsk['kind'] = 'question'): SummaryAsk => ({
  id,
  kind,
  title: id,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at,
  holdsUp: [],
  actions: [],
})

export function session(id: string, parent: string | null, changes: Partial<SessionSummary> = {}): SessionSummary {
  const asks = changes.asks ?? []

  return {
    format: 1,
    sessionKey: keyOf(id),
    sessionId: id,
    provider: 'local',
    client: 'claude-code',
    host: 'host-a',
    name: id,
    project: null,
    agent: 'Claude',
    role: parent === null ? 'standalone' : 'delegate',
    explicitParentKey: parent === null ? null : keyOf(parent),
    nativeParentKey: null,
    state: asks.length > 0 ? 'waiting' : 'running',
    writtenAt: 1_000,
    pid: 1,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: asks.length, findings: 0, prs: 0 },
    asks,
    findings: [],
    prs: [],
    delegates: [],
    ...(asks.length === 0 ? { needsNothing: true as const } : {}),
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
    ...changes,
  }
}

export const helper = (name: string, status: SummaryDelegate['status']) => ({ name, status, summary: null, ref: name })

export const terminal = (ref: string, id: string | null, isBlocked: boolean): LiveTerminal => ({
  address: `${ref} ${id}`,
  host: 'host-a',
  ref,
  sessionKey: id === null ? null : keyOf(id),
  isBlocked,
})

export const damaged = (id: string): DegradedSource => ({
  provider: 'local',
  host: 'host-a',
  cause: 'damaged',
  why: '',
  since: 1,
  affectedSessionKeys: [keyOf(id)],
})
