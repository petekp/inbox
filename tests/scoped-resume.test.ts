import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { buildScopedView } from '../core/view/scoped-view'
import { groupScopedAsks } from '../core/view/scoped-groups'

const stop = (id: string, stopKind: SummaryAsk['stopKind']): SummaryAsk => ({
  id: 'session',
  kind: 'stop',
  title: `Stopped ${id}`,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at: 1_000,
  holdsUp: [],
  actions: ['Resume'],
  stopKind,
  lastResume: null,
})

function stopped(sessionId: string, stopKind: SummaryAsk['stopKind']): SessionSummary {
  return {
    format: 1,
    sessionKey: sessionKeyOf('herdr', 'local', sessionId),
    sessionId,
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'waiting',
    writtenAt: 1_000,
    pid: null,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: true,
    stopReason: null,
    counts: { needsYou: 1, findings: 0, prs: 0 },
    asks: [stop(sessionId, stopKind)],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['resume'] },
  }
}

describe('scoped Resume all', () => {
  test('multi-session scopes put API error stops first in their own group, and one session keeps its stop in place', () => {
    const summaries = [
      stopped('limit', 'usage-limit'),
      stopped('overloaded', 'api-error'),
      stopped('reset', 'api-error'),
    ]
    const groupsIn = (scope: Parameters<typeof groupScopedAsks>[1] & object) =>
      groupScopedAsks(buildScopedView({ summaries, scope, mode: 'desktop' }).asks, scope)

    const all = groupsIn({ kind: 'all' })
    expect(all[0]?.id).toBe('api-error-stops')
    expect(all[0]?.title).toBe('Stopped by an API error')
    expect(all[0]?.rows.map(r => r.sessionKey).sort()).toEqual([
      sessionKeyOf('herdr', 'local', 'overloaded'),
      sessionKeyOf('herdr', 'local', 'reset'),
    ])
    expect(all.slice(1).flatMap(g => g.rows.map(r => r.sessionKey))).toEqual([sessionKeyOf('herdr', 'local', 'limit')])

    const one = { kind: 'session' as const, sessionKey: sessionKeyOf('herdr', 'local', 'overloaded') }
    expect(groupsIn(one).map(g => g.id)).not.toContain('api-error-stops')
  })
})
