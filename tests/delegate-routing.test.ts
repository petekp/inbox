import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import {
  buildSessionTree,
  hasLiveNonDelegateChild,
  liveAncestorsOf,
  sessionKeyOf,
  sessionModeOf,
  type SessionMode,
  type SessionSummary,
} from '../core/domain/session-tree'
import { recorded } from '../core/runtime/session-presses'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { Run } from '../core/domain/gh'
import { resolveDelegateSession } from '../core/remote/delegate-routing'
import { delegateSession } from '../core/remote/hc-terminals'
import { herdrTarget } from '../core/remote/herdr'
import { sessionSummaryOf } from '../core/remote/summary'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'

function makeSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  const sessionId = overrides.sessionId ?? 's1'
  const host = overrides.host ?? 'local'
  const provider = overrides.provider ?? 'local'
  return {
    format: 1,
    sessionKey: overrides.sessionKey ?? sessionKeyOf(provider, host, sessionId),
    sessionId,
    provider,
    client: 'claude-code',
    host,
    name: overrides.name ?? sessionId,
    project: '/repo',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'idle',
    writtenAt: 1_000,
    pid: 100,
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

test('the terminal that started a delegate takes its asks only as one of several coordinators of its domain', async () => {
  const running = (address: string, labels: object) => ({
    address,
    state: 'live',
    status: { app: 'claude-code' },
    labels: { 'inbox.session': address, ...labels },
  })
  const domain = { 'fleet.role': 'coordinator', 'fleet.domain': 'inbox' }
  const routed = (labels: object, others: object[]) => {
    const terminals = [{ address: 't9', parent: 't1', labels }, ...others]
    const stdout = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { terminals } })
    const run: Run = async () => ({ code: 0, stdout, stderr: '' })
    return delegateSession(herdrTarget({ HC_TERMINAL_ID: 't9', HOME: '/home/person' }), run)
  }

  expect(await routed({ 'fleet.domain': 'inbox' }, [running('t1', domain), running('t5', domain)])).toEqual({
    parent: 't1',
  })
  expect(await routed({ 'fleet.domain': 'inbox' }, [running('t1', {}), running('t5', domain)])).toEqual({
    parent: 't5',
  })
  expect(await routed({ 'fleet.parent': 't7' }, [running('t1', {})])).toBeNull()
})

describe('platform-agnostic modes and fail-closed delegate routing', () => {
  test('sessionModeOf, hasLiveNonDelegateChild, liveAncestorsOf, and tree.fleets ignore 0-live-child coordinators', () => {
    const meta = makeSummary({ sessionId: 'meta', role: 'coordinator', state: 'idle' })
    const zeroCoord = makeSummary({ sessionId: 'zero', role: 'coordinator', state: 'idle' })
    const endedChildCoord = makeSummary({
      sessionId: 'ended-only',
      role: 'coordinator',
      state: 'idle',
    })
    const endedKid = makeSummary({
      sessionId: 'ended-kid',
      role: 'delegate',
      state: 'ended',
      explicitParentKey: endedChildCoord.sessionKey,
    })
    const domCoord = makeSummary({
      sessionId: 'dom',
      role: 'coordinator',
      explicitParentKey: meta.sessionKey,
      state: 'running',
    })
    const domainOnlyCoord = makeSummary({ sessionId: 'single-dom', role: 'coordinator', state: 'idle' })
    const domDelegate = makeSummary({
      sessionId: 'wrk',
      role: 'delegate',
      explicitParentKey: domainOnlyCoord.sessionKey,
      state: 'running',
    })
    const solo = makeSummary({ sessionId: 'solo', role: 'standalone', state: 'idle' })

    const tree = buildSessionTree([
      meta,
      zeroCoord,
      endedChildCoord,
      endedKid,
      domCoord,
      domainOnlyCoord,
      domDelegate,
      solo,
    ])
    expect(tree.fleets.map(f => f.summary.sessionId)).toEqual(['meta', 'single-dom'])
    const root = tree.byKey.get(meta.sessionKey)
    const domain = tree.byKey.get(domainOnlyCoord.sessionKey)
    if (!root || !domain) throw new Error('Missing coordinator')
    expect(hasLiveNonDelegateChild(root)).toBe(true)
    expect(hasLiveNonDelegateChild(domain)).toBe(false)
    expect(liveAncestorsOf(tree, domCoord.sessionKey).map(n => n.summary.sessionId)).toEqual(['meta'])

    const modes: SessionMode[] = [
      sessionModeOf(tree, meta.sessionKey),
      sessionModeOf(tree, domainOnlyCoord.sessionKey),
      sessionModeOf(tree, zeroCoord.sessionKey),
      sessionModeOf(tree, domCoord.sessionKey),
      sessionModeOf(tree, domDelegate.sessionKey),
      sessionModeOf(tree, solo.sessionKey),
    ]
    expect(modes).toEqual(['supervisor', 'coordinator', 'coordinator', 'subordinate', 'delegate', 'isolated'])
  })

  test('sessionSummaryOf keeps explicitParentKey adopted peers as standalone and infers delegate from nativeParentKey', () => {
    const s = emptySession()
    const v = sessionView(s, 1_000, 5_000, NO_HOLDS)
    const adoptedPeer = sessionSummaryOf({
      sessionKey: 'local:local:peer',
      sessionId: 'peer',
      provider: 'local',
      client: 'claude-code',
      host: 'local',
      name: 'Eve',
      project: '/repo',
      agent: 'Claude',
      explicitParentKey: 'local:local:meta',
      nativeParentKey: null,
      writtenAt: 1_000,
      session: s,
      view: v,
    })
    expect(adoptedPeer.role).toBe('standalone')

    const spawnedWorker = sessionSummaryOf({
      sessionKey: 'local:local:wrk',
      sessionId: 'wrk',
      provider: 'local',
      client: 'claude-code',
      host: 'local',
      name: 'wrk',
      project: '/repo',
      agent: 'Claude',
      explicitParentKey: null,
      nativeParentKey: 'local:local:coord',
      writtenAt: 1_000,
      session: s,
      view: v,
    })
    expect(spawnedWorker.role).toBe('delegate')
  })

  test('a local delegate routes asks only to a distinct live parent', async () => {
    const parent = makeSummary({ sessionId: 'parent-1', pid: 4242, state: 'idle' })
    const source = {
      env: { INBOX_PARENT: parent.sessionKey, INBOX_ROLE: 'delegate' },
      run: async () => ({ code: 1, stdout: '', stderr: '' }),
      herdrTarget: null,
      stateFolder: '/state',
      localFiles: {
        list: async () => ['claude-code-parent-1.json'],
        read: async () => JSON.stringify(parent),
        livePids: async () => new Set([4242]),
      },
    }
    const delegate = await resolveDelegateSession(source, 'child')
    expect(delegate).toEqual({ parent: null })
    const answer = recorded(
      CLAUDE_CODE,
      emptySession(),
      'record',
      { kind: 'question', ask: 'Ship the build?' },
      1000,
      TOOL_FIELDS,
      delegate,
    )
    expect(answer.result).toContain('the session that started this one')
    expect(await resolveDelegateSession(source, parent.sessionId)).toBeNull()
    expect(await resolveDelegateSession({ ...source, env: { INBOX_PARENT: parent.sessionKey } }, 'child')).toBeNull()
    for (const files of [
      { list: async () => [] },
      { list: async () => ['codex-parent-1.json', 'omp-parent-1.json'] },
      { read: async () => JSON.stringify({ ...parent, state: 'unreachable' }) },
      { read: async () => JSON.stringify({ ...parent, role: 'delegate' }) },
      { livePids: async () => null },
      { livePids: async () => new Set<number>() },
    ]) {
      expect(
        await resolveDelegateSession({ ...source, localFiles: { ...source.localFiles, ...files } }, 'child'),
      ).toBeNull()
    }
  })
})
