import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { topologyFromEnv } from '../core/domain/session-role'
import {
  buildSessionTree,
  hasLiveSession,
  herdrSessionTitle,
  nameUnderSession,
  parseScopeKey,
  resolveScope,
  scopeKeyOf,
  sessionDisplayName,
  sessionKeyOf,
  type SessionSummary,
  type SessionTree,
  type SummaryAsk,
} from '../core/domain/session-tree'
import { askUrgencyTier, compareSummaryAsks } from '../core/domain/ask-order'
import { agentsPerTab } from '../core/remote/herdr-labels'

function ask(overrides: Partial<SummaryAsk> = {}): SummaryAsk {
  return {
    id: 'i1',
    kind: 'question',
    title: 'Ship migration?',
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

function summary(overrides: Partial<SessionSummary> = {}): SessionSummary {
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
    pid: 101,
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

describe('session-tree', () => {
  test('explicitParentKey overrides nativeParentKey across hosts and resolves fleet scopes', () => {
    const coord = summary({
      sessionId: 'coord',
      host: 'host-a',
      role: 'coordinator',
      name: 'Release coordinator',
    })
    const wrongNativeParent = summary({ sessionId: 'other', host: 'host-a', name: 'Other shell' })
    const childRemote = summary({
      sessionId: 'child-b',
      host: 'host-b',
      provider: 'herdr',
      role: 'delegate',
      name: 'Auth worker',
      nativeParentKey: wrongNativeParent.sessionKey,
      explicitParentKey: coord.sessionKey,
    })
    const grandChild = summary({
      sessionId: 'grand-b',
      host: 'host-b',
      role: 'delegate',
      name: 'Test runner',
      nativeParentKey: childRemote.sessionKey,
    })
    const solo = summary({ sessionId: 'solo', host: 'host-a', name: 'Docs cleanup' })

    const tree: SessionTree = buildSessionTree([solo, grandChild, childRemote, wrongNativeParent, coord])

    expect(tree.roots.map(r => r.summary.sessionId)).toEqual(['coord', 'solo', 'other'])
    expect(tree.fleets.map(f => f.summary.sessionKey)).toEqual([coord.sessionKey])
    expect(tree.byKey.get(coord.sessionKey)?.children.map(c => c.summary.sessionId)).toEqual(['child-b'])
    expect(tree.byKey.get(childRemote.sessionKey)?.children.map(c => c.summary.sessionId)).toEqual(['grand-b'])

    expect(resolveScope(tree, { kind: 'fleet', rootKey: coord.sessionKey }).map(s => s.sessionId)).toEqual([
      'coord',
      'child-b',
      'grand-b',
    ])
    expect(resolveScope(tree, { kind: 'session', sessionKey: solo.sessionKey }).map(s => s.sessionId)).toEqual(['solo'])
    expect(resolveScope(tree, { kind: 'fleet', rootKey: 'missing' })).toEqual([])
  })

  test('breaks cycles deterministically and promotes orphans when parent is missing, ended, or unreachable', () => {
    const a = summary({
      sessionId: 'a',
      explicitParentKey: 'local:host-a:b',
      asks: [ask({ id: 'qa' })],
      state: 'waiting',
    })
    const b = summary({ sessionId: 'b', explicitParentKey: 'local:host-a:a' })
    const deadParent = summary({ sessionId: 'dead', state: 'ended' })
    const orphanOfDead = summary({
      sessionId: 'od',
      explicitParentKey: deadParent.sessionKey,
      state: 'waiting',
      asks: [ask()],
    })
    const offParent = summary({ sessionId: 'off', host: 'host-b', state: 'unreachable', unreachableSince: 500 })
    const orphanOfOff = summary({ sessionId: 'oo', explicitParentKey: offParent.sessionKey, state: 'idle' })
    const orphanMissing = summary({ sessionId: 'om', explicitParentKey: 'local:host-a:gone', state: 'running' })

    const tree = buildSessionTree([a, b, deadParent, orphanOfDead, offParent, orphanOfOff, orphanMissing])

    expect(resolveScope(tree, { kind: 'all' })).toHaveLength(7)
    expect(tree.roots.some(r => r.summary.sessionId === 'od' && r.orphanedUnder?.reason === 'ended')).toBe(true)
    expect(tree.roots.some(r => r.summary.sessionId === 'oo' && r.orphanedUnder?.reason === 'unreachable')).toBe(true)
    expect(tree.roots.some(r => r.summary.sessionId === 'om' && r.orphanedUnder?.reason === 'missing')).toBe(true)
    const promotedCycleNode = [tree.byKey.get(a.sessionKey)!, tree.byKey.get(b.sessionKey)!].find(
      n => n.orphanedUnder?.reason === 'cycle',
    )
    expect(promotedCycleNode).toBeDefined()
  })

  test('scopeKeyOf and parseScopeKey round-trip, and topologyFromEnv validates INBOX_PARENT and INBOX_ROLE', () => {
    const allKey = scopeKeyOf({ kind: 'all' })
    const fleetKey = scopeKeyOf({ kind: 'fleet', rootKey: 'herdr:host-a:s1' })
    const sessionKey = scopeKeyOf({ kind: 'session', sessionKey: 'local:host-b:s2' })

    expect(parseScopeKey(allKey)).toEqual({ kind: 'all' })
    expect(parseScopeKey(fleetKey)).toEqual({ kind: 'fleet', rootKey: 'herdr:host-a:s1' })
    expect(parseScopeKey(sessionKey)).toEqual({ kind: 'session', sessionKey: 'local:host-b:s2' })
    expect(parseScopeKey('scope:fleet:')).toBeNull()
    expect(parseScopeKey('bogus')).toBeNull()

    expect(topologyFromEnv({ INBOX_PARENT: ' local:host-a:c1 ', INBOX_ROLE: 'delegate' })).toEqual({
      explicitParentKey: 'local:host-a:c1',
      role: 'delegate',
    })
    expect(topologyFromEnv({ INBOX_PARENT: 'bad\u0000id', INBOX_ROLE: 'unknown-role' })).toEqual({
      explicitParentKey: null,
      role: null,
    })
  })

  test('Mobile urgency ordering sorts Tier 1 stops/permissions -> Tier 2 quick -> Tier 3 design choices/desktop-only', () => {
    const t3Design = ask({ id: 'd', kind: 'question', isDesignChoice: true, at: 100 })
    const t3Desktop = ask({ id: 'k', kind: 'task', options: [], desktopOnly: true, at: 150 })
    const t2Older = ask({ id: 'q1', kind: 'question', at: 200 })
    const t2Newer = ask({ id: 'q2', kind: 'task', at: 500 })
    const t1Perm = ask({ id: 'p', kind: 'permission', at: 800 })
    const t1Stop = ask({ id: 'session', kind: 'stop', at: 700 })

    expect(askUrgencyTier(t1Stop)).toBe(1)
    expect(askUrgencyTier(t1Perm)).toBe(1)
    expect(askUrgencyTier(t2Older)).toBe(2)
    expect(askUrgencyTier(t3Design)).toBe(3)
    expect(askUrgencyTier(t3Desktop)).toBe(3)

    const items = [t3Desktop, t2Newer, t3Design, t1Perm, t2Older, t1Stop].map(a => ({
      sessionKey: 'local:host-a:s1',
      ask: a,
    }))
    const mobileIds = [...items].sort((x, y) => compareSummaryAsks(x, y, 'mobile')).map(x => x.ask.id)
    expect(mobileIds).toEqual(['session', 'p', 'q1', 'q2', 'd', 'k'])
  })

  test('3-level fleet keeps live grandchild under live ancestor when intermediate parent ends', () => {
    const topCoord = summary({ sessionId: 'top', role: 'coordinator', name: 'Top Coord' })
    const subCoord = summary({
      sessionId: 'sub',
      role: 'coordinator',
      state: 'ended',
      name: 'Dead Sub',
      explicitParentKey: topCoord.sessionKey,
    })
    const worker = summary({
      sessionId: 'wrk',
      role: 'delegate',
      state: 'waiting',
      name: 'Live Worker',
      explicitParentKey: subCoord.sessionKey,
      asks: [ask({ id: 'q1' })],
    })

    const tree = buildSessionTree([worker, subCoord, topCoord])
    expect(tree.roots.map(r => r.summary.sessionId)).toEqual(['top'])
    const wrkNode = tree.byKey.get(worker.sessionKey)!
    expect(wrkNode.parentKey).toBe(topCoord.sessionKey)
    expect(wrkNode.orphanedUnder).toEqual({
      key: subCoord.sessionKey,
      name: 'Dead Sub',
      reason: 'ended',
    })
    const fleet = resolveScope(tree, { kind: 'fleet', rootKey: topCoord.sessionKey })
    expect(fleet.map(s => s.sessionId)).toContain('wrk')
  })

  test('normalizes meta-coordinator role and resolves bare sessionId or cross-provider explicitParentKey', () => {
    expect(topologyFromEnv({ INBOX_ROLE: 'meta-coordinator', INBOX_PARENT: 'domain-1' })).toEqual({
      role: 'coordinator',
      explicitParentKey: 'domain-1',
    })

    const meta = summary({
      sessionId: 'meta-1',
      provider: 'herdr',
      host: 'local',
      role: 'coordinator',
      name: 'Meta',
    })
    const domain = summary({
      sessionId: 'domain-1',
      provider: 'local',
      host: 'local',
      role: 'coordinator',
      name: 'Inbox',
      explicitParentKey: 'meta-1',
    })
    const worker = summary({
      sessionId: 'worker-1',
      provider: 'codex-desktop',
      host: 'm2',
      role: 'delegate',
      name: 'Worker',
      explicitParentKey: 'herdr:other-host:domain-1',
    })

    const tree = buildSessionTree([worker, domain, meta])
    expect(tree.roots.map(r => r.summary.sessionId)).toEqual(['meta-1'])
    expect(tree.fleets.map(f => f.summary.sessionKey)).toEqual([meta.sessionKey])
    expect(tree.byKey.get(domain.sessionKey)?.parentKey).toBe(meta.sessionKey)
    expect(tree.byKey.get(worker.sessionKey)?.parentKey).toBe(domain.sessionKey)
    expect(tree.byKey.get(worker.sessionKey)?.orphanedUnder).toBeNull()
  })

  test('sessionDisplayName strips terminal glyphs and suffixes, and hasLiveSession excludes ended fleets', () => {
    expect(sessionDisplayName('✳ ⠂ Alpha coordinator session')).toBe('Alpha')
    expect(sessionDisplayName('✳ Backend - Claude Code')).toBe('Backend')
    expect(sessionDisplayName('Login · Claude')).toBe('Login')
    expect(sessionDisplayName('Login (Codex)')).toBe('Login')
    expect(sessionDisplayName('Fix Codex')).toBe('Fix Codex')
    expect(sessionDisplayName('Compare Claude')).toBe('Compare Claude')
    expect(sessionDisplayName('Coordinator for local setup')).toBe('Coordinator for local setup')
    expect(sessionDisplayName('   ', '✳ fallback-repo')).toBe('fallback-repo')

    expect(
      herdrSessionTitle({
        tabName: 'Custom Workspace',
        title: 'Generic coordinator session',
        programName: 'Claude Code',
      }),
    ).toBe('Custom Workspace')
    expect(
      herdrSessionTitle({
        tabName: null,
        where: 'repo / Inbox Mod',
        title: 'Domain coordinator session',
        programName: 'Claude Code',
      }),
    ).toBe('Domain')
    expect(
      herdrSessionTitle({
        where: 'repo / Inbox Mod',
        title: 'Domain coordinator session',
        programName: 'Claude Code',
      }),
    ).toBe('Inbox Mod')
    expect(
      herdrSessionTitle({
        where: 'repo / Inbox Mod',
        title: '✳ Auth Fix',
        programName: 'Claude Code',
        sharedTab: true,
      }),
    ).toBe('Auth Fix')
    expect(
      herdrSessionTitle({
        explicitTitle: '✳ API Coordinator',
        where: 'repo / Inbox Mod',
        title: 'Other title',
      }),
    ).toBe('API Coordinator')
    expect(
      herdrSessionTitle({
        where: 'repo / 2',
        title: '✳ Feature work',
        programName: 'Claude Code',
      }),
    ).toBe('Feature work')

    const endedCoord = summary({ sessionId: 'c-ended', role: 'coordinator', state: 'ended', name: 'Old Coord' })
    const endedChild = summary({
      sessionId: 'c-ended-child',
      role: 'delegate',
      state: 'ended',
      explicitParentKey: endedCoord.sessionKey,
    })
    const liveWorker = summary({
      sessionId: 'c-live-worker',
      role: 'delegate',
      state: 'running',
      explicitParentKey: 'coord-with-live-child',
    })
    const endedCoordWithLiveChild = summary({
      sessionId: 'coord-with-live-child',
      role: 'coordinator',
      state: 'ended',
      name: 'Recovering Coord',
    })

    const tree = buildSessionTree([endedCoord, endedChild, endedCoordWithLiveChild, liveWorker])
    expect(hasLiveSession(tree.byKey.get(endedCoord.sessionKey)!)).toBe(false)
    expect(
      hasLiveSession({
        summary: endedCoordWithLiveChild,
        parentKey: null,
        orphanedUnder: null,
        children: [tree.byKey.get(liveWorker.sessionKey)!],
      }),
    ).toBe(true)
    expect(tree.fleets.map(f => f.summary.sessionId)).toEqual([])
  })
})

test('a tab with one session beside a shell split names it by the tab, and a tab with another agent by each title', () => {
  const agent = (sessionId: string) => ({ labels: { 'inbox.session': sessionId, 'herdr.tab': 'tb1' }, isAgent: true })
  const shell = { labels: { 'herdr.tab': 'tb1' }, isAgent: false }
  const unsafeId = { labels: { 'inbox.session': '../s3', 'herdr.tab': 'tb1' }, isAgent: false }
  const agentWithoutInbox = { labels: { 'herdr.tab': 'tb1' }, isAgent: true }
  const nameIn = (tab: { labels: Record<string, string>; isAgent: boolean }[]) =>
    herdrSessionTitle({
      where: 'repo / Web App',
      title: '✳ Auth Fix',
      programName: 'Claude Code',
      sharedTab: (agentsPerTab(tab, t => t.isAgent).get('tb1') ?? 0) > 1,
    })

  expect(nameIn([agent('s1'), shell, unsafeId])).toBe('Web App')
  expect(nameIn([agent('s1'), agent('s2'), shell])).toBe('Auth Fix')
  expect(nameIn([agent('s1'), agentWithoutInbox])).toBe('Auth Fix')
})

test('a delegate named after the session above it shows its own part of the name', () => {
  expect(nameUnderSession('inbox [0.11.0 live pass]', ['Inbox'])).toBe('0.11.0 live pass')
  expect(nameUnderSession('inbox [0.11.0 live pass]', ['harbor', 'inbox'])).toBe('0.11.0 live pass')
  expect(nameUnderSession('inbox [0.11.0 live pass]', ['harbor'])).toBe('inbox [0.11.0 live pass]')
  expect(nameUnderSession('inbox [ ]', ['inbox'])).toBe('inbox [ ]')
  expect(nameUnderSession('inbox', ['inbox'])).toBe('inbox')
})
