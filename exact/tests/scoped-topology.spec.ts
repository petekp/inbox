import { expect, test } from 'bun:test'

import { federatedScopedView, findCoordinatorRoots } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import { buildScopeEntries, projectScopedSnapshot } from '../bridge/scoped-view'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { fleetScopeId } from '../view-limits'

test('Exact federation honors fleet.parent and regroups domain delegates onto the live coordinator', async () => {
  const now = 20_000
  const coordId = localCatalogId('herdr:host-a:s-coord')
  const endedCoordId = localCatalogId('herdr:host-a:s-ended-coord')
  const childId = localCatalogId('herdr:host-a:s-child-domain')

  const domainEntryList = [
    {
      id: coordId,
      session: 's-coord',
      name: 'Coordinator',
      project: 'inbox',
      location: 'host-a',
      host: 'host-a',
      agent: 'Claude',
      state: 'active' as const,
      reason: '',
      asks: 0,
      attention: '',
      fresh: true,
      readOnly: false,
      duplicate: false,
    },
    {
      id: endedCoordId,
      session: 's-ended-coord',
      name: 'Old Coordinator',
      project: 'inbox',
      location: 'host-a',
      host: 'host-a',
      agent: 'Claude',
      state: 'ended' as const,
      reason: 'This session ended.',
      asks: 0,
      attention: '',
      fresh: false,
      readOnly: true,
      duplicate: false,
    },
    {
      id: childId,
      session: 's-child-domain',
      name: 'Child',
      project: 'inbox',
      location: 'host-a',
      host: 'host-a',
      agent: 'Claude',
      state: 'waiting' as const,
      reason: '',
      asks: 3,
      attention: 'Asks 3',
      fresh: true,
      readOnly: false,
      duplicate: false,
    },
  ]

  const domainMeta = new Map([
    [
      endedCoordId,
      { role: 'coordinator' as const, explicitParentRaw: null, nativeParentRaw: null, fleetDomain: 'inbox' },
    ],
    [coordId, { role: 'coordinator' as const, explicitParentRaw: null, nativeParentRaw: null, fleetDomain: 'inbox' }],
    [childId, { role: null, explicitParentRaw: 't-gone', nativeParentRaw: 't-gone', fleetDomain: 'inbox' }],
  ])

  const domainRoots = findCoordinatorRoots(domainEntryList, domainMeta, new Map())
  expect(domainRoots).toContainEqual({
    catalogId: coordId,
    name: 'Coordinator',
    asks: 3,
    state: 'waiting',
    attention: 'Asks 3',
  })
  expect(domainRoots.find(r => r.catalogId === endedCoordId)?.asks).toBe(0)

  const scopeEntries = buildScopeEntries(domainEntryList, domainRoots)
  expect(scopeEntries.some(e => e.id === fleetScopeId(coordId) && e.asks === 3)).toBe(true)

  const domainHerdrEntries = new Map([
    [
      endedCoordId,
      {
        binding: {
          source: 'herdr' as const,
          socket: 's',
          appHome: '/app',
          session: 's-ended-coord',
          terminal: 't-old',
        },
        entry: { ...domainEntryList[1]!, asks: 0 },
      },
    ],
    [
      coordId,
      {
        binding: { source: 'herdr' as const, socket: 's', appHome: '/app', session: 's-coord', terminal: 't-coord' },
        entry: { ...domainEntryList[0]!, state: 'disconnected' as const, reason: 'Offline' },
      },
    ],
    [
      childId,
      {
        binding: {
          source: 'herdr' as const,
          socket: 's',
          appHome: '/app',
          session: 's-child-domain',
          terminal: 't-kid',
        },
        entry: { ...domainEntryList[2]!, state: 'disconnected' as const, reason: 'Offline' },
      },
    ],
  ])

  const federated = await federatedScopedView({
    scopeId: fleetScopeId(coordId),
    mode: 'desktop',
    herdrEntries: domainHerdrEntries,
    metaById: domainMeta,
    terminals: [],
    now,
  })
  expect(federated.statusRows.map(r => r.title)).toContain('Coordinator (Claude · host-a)')
  expect(federated.statusRows.map(r => r.title)).toContain('Child (Claude · host-a)')
})

test('3-level local and Herdr meta-coordinator trees roll up only top-level fleets and project Status branch/jointBeside connectors + Asks lineage', () => {
  const now = 30_000
  const metaKey = sessionKeyOf('local', 'local', 'meta-1')
  const domAKey = sessionKeyOf('local', 'local', 'dom-a')
  const domBKey = sessionKeyOf('local', 'local', 'dom-b')
  const wrk1Key = sessionKeyOf('local', 'local', 'wrk-1')

  const makeLocal = (overrides: Partial<SessionSummary>): SessionSummary => ({
    format: 1,
    sessionKey: metaKey,
    sessionId: 'meta-1',
    provider: 'local',
    client: 'claude-code',
    host: 'local',
    name: 'Meta Coordinator',
    project: '/repo',
    agent: 'Claude',
    role: 'coordinator',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'running',
    writtenAt: now,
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
    capabilities: { canFocus: false, remoteActions: ['answer'] },
    ...overrides,
  })

  const meta = makeLocal({ sessionKey: metaKey, sessionId: 'meta-1', name: 'Meta Coordinator', role: 'coordinator' })
  const domA = makeLocal({
    sessionKey: domAKey,
    sessionId: 'dom-a',
    name: 'Domain A',
    role: 'coordinator',
    explicitParentKey: 'meta-1',
  })
  const domB = makeLocal({
    sessionKey: domBKey,
    sessionId: 'dom-b',
    name: 'Domain B',
    role: 'coordinator',
    explicitParentKey: 'meta-1',
  })
  const wrk1 = makeLocal({
    sessionKey: wrk1Key,
    sessionId: 'wrk-1',
    name: 'Worker 1',
    role: 'delegate',
    state: 'waiting',
    explicitParentKey: domAKey,
    counts: { needsYou: 1, findings: 0, prs: 0 },
    asks: [
      {
        id: 'q1',
        kind: 'question',
        title: 'Approve tree?',
        context: null,
        options: ['Yes'],
        rec: 'Yes',
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 1000,
        holdsUp: [],
        actions: ['Yes'],
      },
    ],
  })

  const byId = new Map([meta, domA, domB, wrk1].map(s => [localCatalogId(s.sessionKey), s]))
  const combined = [meta, domA, domB, wrk1].map(s => ({
    id: localCatalogId(s.sessionKey),
    session: s.sessionId,
    name: s.name,
    project: 'repo',
    location: 'local',
    host: 'local',
    agent: 'Claude',
    state: s.state === 'waiting' ? ('waiting' as const) : ('working' as const),
    reason: '',
    asks: s.asks.length,
    attention: '',
    fresh: true,
    readOnly: false,
    duplicate: false,
  }))

  const roots = findCoordinatorRoots(combined, new Map(), new Map(), id => byId.get(id))
  expect(roots.map(r => [r.name, r.asks, r.state])).toEqual([['Meta Coordinator', 1, 'waiting']])

  const projected = projectScopedSnapshot({
    scopeId: fleetScopeId(localCatalogId(metaKey)),
    summaries: [meta, domA, domB, wrk1],
    rootKey: metaKey,
    now,
    idOfSessionKey: localCatalogId,
  })
  expect(projected.view.asks[0]?.context).toBe('Meta Coordinator › Domain A › Worker 1 · local')

  const domARow = projected.view.statusRows.find(r => r.title.startsWith('Domain A'))
  const wrk1Row = projected.view.statusRows.find(r => r.title.startsWith('Worker 1'))
  const wrkAskRow = projected.view.statusRows.find(r => r.title === 'Approve tree?')
  const domBRow = projected.view.statusRows.find(r => r.title.startsWith('Domain B'))
  expect(domARow).toMatchObject({ depth: 1, branch: 'mid', jointBeside: '' })
  expect(wrk1Row).toMatchObject({ depth: 2, branch: 'last', jointBeside: 'connector' })
  expect(wrkAskRow).toMatchObject({ depth: 3, branch: 'last', jointBeside: 'connector' })
  expect(domBRow).toMatchObject({ depth: 1, branch: 'last', jointBeside: '' })
})
