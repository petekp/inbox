import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { REMOTE_PRESS_EXPIRY_MS, refusal, rowVersion, withRemoteExpiry } from '../core/domain/preconditions'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { sessionSummaryOf } from '../core/remote/summary'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import {
  buildScopedView,
  scopedRowKey,
  type ScopeChip,
  type ScopedAskRow,
  type ScopedFindingRow,
  type ScopedPrRow,
  type ScopedStatusNode,
  type ScopedView,
} from '../core/view/scoped-view'

function ask(overrides: Partial<SummaryAsk> = {}): SummaryAsk {
  return {
    id: 'q1',
    kind: 'question',
    title: 'Proceed?',
    context: null,
    options: ['Yes', 'No'],
    rec: 'Yes',
    recReason: null,
    isDesignChoice: false,
    desktopOnly: false,
    at: 1_000,
    holdsUp: [],
    actions: ['Yes', 'No'],
    ...overrides,
  }
}

function makeSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  const sessionId = overrides.sessionId ?? 's1'
  const host = overrides.host ?? 'host-a'
  const provider = overrides.provider ?? 'local'
  return {
    format: 1,
    sessionKey: overrides.sessionKey ?? sessionKeyOf(provider, host, sessionId),
    sessionId,
    provider,
    client: 'claude-code',
    host,
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'idle',
    writtenAt: 1_000,
    pid: 1,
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
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
    ...overrides,
  }
}

describe('scoped-view', () => {
  test('maintains unique row keys across sessions, never marks multi-session Status seen, and attaches inline asks', () => {
    const coord = makeSummary({
      sessionId: 'coord',
      name: 'Release fleet',
      role: 'coordinator',
      state: 'waiting',
      asks: [ask({ id: 'q1', title: 'Approve deploy?', at: 200 })],
    })
    const child = makeSummary({
      sessionId: 'worker',
      name: 'Auth worker',
      explicitParentKey: coord.sessionKey,
      role: 'delegate',
      state: 'waiting',
      asks: [ask({ id: 'q1', title: 'Rotate token?', at: 100 })],
    })

    const multi: ScopedView = buildScopedView({ summaries: [coord, child], scope: { kind: 'all' }, mode: 'desktop' })
    const _ask: ScopedAskRow | undefined = multi.asks[0]
    const _chip: ScopeChip | undefined = multi.chips[0]
    const _node: ScopedStatusNode | undefined = multi.status.nodes[0]
    const _finding: ScopedFindingRow | undefined = multi.findings[0]
    const _pr: ScopedPrRow | undefined = multi.prs[0]
    expect(
      _ask?.ask.id === undefined ||
        _chip !== undefined ||
        _node !== undefined ||
        _finding === undefined ||
        _pr === undefined,
    ).toBe(true)
    expect(multi.isMultiSession).toBe(true)
    expect(multi.marksChildStatusSeen).toBe(false)
    expect(multi.asks.map(r => r.key)).toEqual([
      scopedRowKey(child.sessionKey, 'q1'),
      scopedRowKey(coord.sessionKey, 'q1'),
    ])
    expect(multi.status.nodes).toHaveLength(1)
    expect(multi.status.nodes[0]?.asks).toHaveLength(1)
    expect(multi.status.nodes[0]?.children[0]?.asks[0]?.key).toBe(scopedRowKey(child.sessionKey, 'q1'))
    expect(multi.chips.map(c => c.id)).toEqual(['all', `fleet:${coord.sessionKey}`])

    const single = buildScopedView({
      summaries: [coord, child],
      scope: { kind: 'session', sessionKey: coord.sessionKey },
      focusedSessionKey: coord.sessionKey,
    })
    expect(single.isMultiSession).toBe(false)
    expect(single.marksChildStatusSeen).toBe(true)
    expect(single.elsewhereAsks).toBe(1)
  })

  test('consolidates degraded hosts, forbids false empty states, deduplicates PRs by branch owner, and orders Mobile asks', () => {
    const hostA1 = makeSummary({
      sessionId: 'a1',
      host: 'host-a',
      state: 'waiting',
      asks: [
        ask({ id: 'q3', kind: 'question', isDesignChoice: true, at: 50 }),
        ask({ id: 'q1', kind: 'question', at: 150 }),
      ],
      prs: [
        {
          ref: 'acme/app#42',
          number: 42,
          title: 'Scoped inbox',
          status: 'Blocked',
          tone: 'error',
          isBranchOwner: false,
          updatedAt: 9_000,
          actions: [],
          headSha: 'abc',
        },
      ],
    })
    const hostA2 = makeSummary({
      sessionId: 'a2',
      host: 'host-a',
      state: 'stopped',
      isStopped: true,
      asks: [ask({ id: 'session', kind: 'stop', title: 'Stopped', options: [], at: 500 })],
      prs: [
        {
          ref: 'acme/app#42',
          number: 42,
          title: 'Scoped inbox',
          status: 'Blocked',
          tone: 'error',
          isBranchOwner: true,
          updatedAt: 5_000,
          actions: ['pr-conflicts'],
          headSha: 'abc',
        },
      ],
    })
    const off1 = makeSummary({
      sessionId: 'b1',
      host: 'host-b',
      provider: 'herdr',
      state: 'unreachable',
      unreachableSince: 1_000,
      unreachableWhy: 'SSH timed out',
    })
    const off2 = makeSummary({
      sessionId: 'b2',
      host: 'host-b',
      provider: 'herdr',
      state: 'unreachable',
      unreachableSince: 800,
      unreachableWhy: 'SSH timed out',
    })

    const mobile = buildScopedView({
      summaries: [hostA1, hostA2, off1, off2],
      scope: { kind: 'all' },
      mode: 'mobile',
    })
    expect(mobile.degradedSources).toHaveLength(1)
    expect(mobile.degradedSources[0]).toMatchObject({
      provider: 'herdr',
      host: 'host-b',
      since: 800,
      affectedSessionKeys: [off1.sessionKey, off2.sessionKey],
    })
    expect(mobile.prs).toHaveLength(1)
    expect(mobile.prs[0]?.owningSessionKey).toBe(hostA2.sessionKey)
    expect(mobile.prs[0]?.alsoMentionedIn).toEqual([hostA1.sessionKey])
    expect(mobile.asks.map(a => a.ask.id)).toEqual(['session', 'q1', 'q3'])
    expect(mobile.asks.map(a => a.autoExpand)).toEqual([true, false, false])

    const emptyButDegraded = buildScopedView({
      summaries: [off1],
      scope: { kind: 'all' },
    })
    expect(emptyButDegraded.canSayNothingNeeded).toBe(false)
  })

  test('sessionSummaryOf stays compact and withRemoteExpiry enforces 2-minute deadline via refusal', () => {
    const now = 10_000
    const base = emptySession()
    const s = {
      ...base,
      ledger: {
        ...base.ledger,
        items: [
          {
            id: 'i1',
            kind: 'question' as const,
            label: '1',
            ask: 'Run integration tests?',
            options: ['Yes', 'No'],
            rec: 'Yes',
            recReason: 'Safer before merge',
            helps: [],
            turn: 1,
            at: now - 500,
            from: 'record' as const,
          },
        ],
      },
      stop: {
        kind: 'api-error' as const,
        apiError: { cause: 'overloaded' as const, text: null },
        detail: '',
        resets: null,
        at: now,
      },
    }
    const view = sessionView(s, now, 5_000, NO_HOLDS)
    const sum = sessionSummaryOf({
      sessionKey: 'local:host-a:s1',
      sessionId: 's1',
      provider: 'local',
      client: 'claude-code',
      host: 'host-a',
      name: 'Auth fix',
      project: '/repo/app',
      agent: 'Claude',
      writtenAt: now,
      session: s,
      view,
    })

    expect(JSON.stringify(sum).length).toBeLessThan(1_500)
    expect(sum.asks.map(a => a.id)).toEqual(['session', 'i1'])

    const when = withRemoteExpiry([{ kind: 'row-version', row: 'i1', version: rowVersion(s, 'i1') }], now)
    expect(refusal(s, when, now + 60_000)).toBeNull()
    expect(refusal(s, when, now + REMOTE_PRESS_EXPIRY_MS)).toContain('too old')
  })
})
