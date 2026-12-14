import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { federatedScopedView, findCoordinatorRoots } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import {
  buildScopeEntries,
  projectScopedSnapshot,
  registerScopedActions,
  resolveScopedAction,
} from '../bridge/scoped-view'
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

  const domainMeta = new Map<string, import('../../core/remote/session-parent').ParentClaims>([
    [endedCoordId, { role: 'coordinator' as const, labels: [], herdr: null, domain: 'inbox' }],
    [coordId, { role: 'coordinator' as const, labels: [], herdr: null, domain: 'inbox' }],
    [childId, { role: 'delegate', labels: ['t-gone'], herdr: 't-gone', domain: 'inbox' }],
  ])

  expect(findCoordinatorRoots(domainEntryList, domainMeta, new Map())).toEqual([])
  domainMeta.set(childId, {
    role: 'coordinator' as const,
    labels: ['s-coord'],
    herdr: null,
    domain: 'inbox',
  })
  const domainRoots = findCoordinatorRoots(domainEntryList, domainMeta, new Map())
  expect(domainRoots).toContainEqual({
    catalogId: coordId,
    name: 'Coordinator',
    asks: 3,
    state: 'waiting',
    attention: 'Asks 3',
  })
  expect(domainRoots.find(r => r.catalogId === endedCoordId)).toBeUndefined()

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
  expect(federated.statusRows.map(r => r.title)).toContain('Coordinator (host-a)')
  expect(federated.statusRows.map(r => r.title)).toContain('Child (host-a)')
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
  expect(projected.view.askGroups[0]?.title).toBe('Domain A')
  expect(projected.view.asks[0]?.context).toBe('Worker 1')

  const domARow = projected.view.statusRows.find(r => r.title.startsWith('Domain A'))
  const wrk1Row = projected.view.statusRows.find(r => r.title.startsWith('Worker 1'))
  const wrkAskRow = projected.view.statusRows.find(r => r.title === 'Approve tree?')
  const domBRow = projected.view.statusRows.find(r => r.title.startsWith('Domain B'))
  expect(domARow).toMatchObject({ depth: 1, branch: 'mid', jointBeside: '' })
  expect(wrk1Row).toMatchObject({ depth: 2, branch: 'last', jointBeside: 'connector' })
  expect(wrkAskRow).toMatchObject({ depth: 3, branch: 'last', jointBeside: 'connector' })
  expect(domBRow).toMatchObject({ depth: 1, branch: 'last', jointBeside: '' })
})

test('3-level Status preserves multi-depth ancestor rails, opens each ask as its Asks row, and renders Findings lineage', () => {
  const now = 40_000
  const metaKey = sessionKeyOf('local', 'local', 'meta-2')
  const domAKey = sessionKeyOf('local', 'local', 'dom-2a')
  const domBKey = sessionKeyOf('local', 'local', 'dom-2b')
  const wrk1Key = sessionKeyOf('local', 'local', 'wrk-21')
  const wrk2Key = sessionKeyOf('local', 'local', 'wrk-22')
  const wrk3Key = sessionKeyOf('local', 'local', 'wrk-23')
  const wrk4Key = sessionKeyOf('local', 'local', 'wrk-24')

  const makeLocal = (overrides: Partial<SessionSummary>): SessionSummary => ({
    format: 1,
    sessionKey: metaKey,
    sessionId: 'meta-2',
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
    capabilities: { canFocus: false, remoteActions: ['answer', 'type', 'dismiss'] },
    ...overrides,
  })

  const meta = makeLocal({ sessionKey: metaKey, sessionId: 'meta-2', name: 'Meta Coordinator', role: 'coordinator' })
  const domA = makeLocal({
    sessionKey: domAKey,
    sessionId: 'dom-2a',
    name: 'Inbox Coordinator',
    role: 'coordinator',
    explicitParentKey: metaKey,
  })
  const domB = makeLocal({
    sessionKey: domBKey,
    sessionId: 'dom-2b',
    name: 'Release Coordinator',
    role: 'coordinator',
    explicitParentKey: metaKey,
  })
  const wrk1 = makeLocal({
    sessionKey: wrk1Key,
    sessionId: 'wrk-21',
    name: 'Worker 1',
    role: 'delegate',
    state: 'waiting',
    explicitParentKey: domAKey,
    counts: { needsYou: 1, findings: 1, prs: 0 },
    asks: [
      {
        id: 'q-open',
        kind: 'question',
        title: 'Release headline?',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 1000,
        holdsUp: [],
        actions: [],
      },
    ],
    findings: [{ id: 'f1', kind: 'issue', title: 'Rail gap', detail: null, path: null, at: now - 500 }],
  })
  const wrk2 = makeLocal({
    sessionKey: wrk2Key,
    sessionId: 'wrk-22',
    name: 'Worker 2',
    role: 'delegate',
    state: 'running',
    explicitParentKey: domAKey,
  })
  const wrk3 = makeLocal({
    sessionKey: wrk3Key,
    sessionId: 'wrk-23',
    name: 'Worker 3',
    role: 'delegate',
    state: 'waiting',
    explicitParentKey: domBKey,
    counts: { needsYou: 1, findings: 0, prs: 0 },
    asks: [
      {
        id: 'q-opt',
        kind: 'question',
        title: 'Ship tag?',
        context: null,
        options: ['Yes', 'No'],
        rec: 'Yes',
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 900,
        holdsUp: [],
        actions: ['Yes', 'No'],
      },
    ],
  })
  const wrk4 = makeLocal({
    sessionKey: wrk4Key,
    sessionId: 'wrk-24',
    name: 'Worker 4',
    role: 'delegate',
    state: 'running',
    explicitParentKey: domBKey,
  })

  const projected = projectScopedSnapshot({
    scopeId: fleetScopeId(localCatalogId(metaKey)),
    summaries: [meta, domA, domB, wrk1, wrk2, wrk3, wrk4],
    rootKey: metaKey,
    now,
    idOfSessionKey: localCatalogId,
  })

  const openAskRow = projected.view.statusRows.find(r => r.title === 'Release headline?')
  expect(openAskRow).toMatchObject({ depth: 3, branch: 'last', jointBeside: 'rails:,0,1,' })
  expect(openAskRow?.ask).toBe(`scoped:${wrk1Key}/q-open`)
  expect(openAskRow?.actions.map(a => [a.action, a.target])).toEqual([['toggle-ask', `scoped:${wrk1Key}/q-open`]])

  const optAskRow = projected.view.statusRows.find(r => r.title === 'Ship tag?')
  expect(optAskRow).toMatchObject({ depth: 3, branch: 'last', jointBeside: 'rails:,1,' })
  expect(optAskRow?.ask).toBe(`scoped:${wrk3Key}/q-opt`)
  expect(projected.view.asks.map(a => a.id)).toEqual(expect.arrayContaining([openAskRow?.ask, optAskRow?.ask]))

  // Open-ended asks emphasize Reply as primary, while optioned asks keep Reply quiet.
  const openScopedAsk = projected.view.asks.find(a => a.title === 'Release headline?')
  const optScopedAsk = projected.view.asks.find(a => a.title === 'Ship tag?')
  expect(openScopedAsk?.actions.find(a => a.command === 'reply')?.emphasis).toBe('primary')
  expect(optScopedAsk?.actions.find(a => a.command === 'reply')?.emphasis).toBe('quiet')
  expect(optScopedAsk?.shownActions.map(a => [a.label, a.hotkey])).toEqual([
    ['Yes (recommended)', 'a'],
    ['No', 'b'],
    ['Reply', 't'],
    ['Dismiss', 'x'],
  ])

  // Scoped Status session nodes expose a quiet Open button targeting the child session catalog ID.
  const domANode = projected.view.statusRows.find(r => r.id === `scoped-node ${domAKey}`)
  expect(domANode?.actions).toEqual([
    {
      key: '',
      collapse: '',
      action: 'select-session',
      target: localCatalogId(domAKey),
      label: 'Open',
      text: '',
      emphasis: 'quiet',
      disabled: false,
    },
  ])

  // Scoped findings expose Fix, Reply, Dismiss and Fix resolves to an `address` press.
  registerScopedActions(projected.actions)
  const finding = projected.view.findings[0]!
  expect(projected.view.findingGroups[0]?.title).toBe('Inbox Coordinator')
  expect(finding.context).toBe('Worker 1')
  expect(finding.actions.map(a => [a.label, a.hotkey])).toEqual([
    ['Fix', 'a'],
    ['Reply', 't'],
    ['Dismiss', 'x'],
  ])
  expect(finding.actions[0]?.emphasis).toBe('primary')
  expect(resolveScopedAction(finding.actions[0]!.key, fleetScopeId(localCatalogId(metaKey)))).toMatchObject({
    sessionKey: wrk1Key,
    press: { action: 'address', id: 'f1' },
  })

  // Contract wiring: Status Open jumps to session and Status ActionPill honors emphasis.
  const appStatus = readFileSync(resolve(import.meta.dir, '../app-status.contract'), 'utf8')
  const statusRow = readFileSync(resolve(import.meta.dir, '../status-row.contract'), 'utf8')
  expect(appStatus).toContain('else if item.action == "select-session" and item.target != ""')
  expect(appStatus).toContain('selectSession(item.target)')
  expect(statusRow).toContain('emphasis=(a.emphasis != "" ? a.emphasis : "normal")')
})

test('projectScopedSnapshot matches exact model.contract shapes with zero excess or missing keys', () => {
  const contract = readFileSync(resolve(import.meta.dir, '../model.contract'), 'utf8')
  const shapes = new Map<string, Set<string>>()
  let currentShape: string | null = null
  for (const line of contract.split('\n')) {
    const m = /^shape (\w+)/.exec(line)
    if (m) {
      currentShape = m[1]!
      shapes.set(currentShape, new Set())
      continue
    }
    if (currentShape && /^  (\w+):/.test(line)) {
      shapes.get(currentShape)!.add(line.trim().split(':')[0]!)
    } else if (line.trim() !== '' && !line.startsWith('  ')) {
      currentShape = null
    }
  }

  const assertShape = (obj: unknown, shapeName: string) => {
    const allowed = shapes.get(shapeName)
    expect(allowed).toBeDefined()
    expect(obj && typeof obj === 'object' && !Array.isArray(obj)).toBe(true)
    const keys = Object.keys(obj as Record<string, unknown>)
    const extra = keys.filter(k => !allowed!.has(k))
    const missing = [...allowed!].filter(k => !(k in (obj as Record<string, unknown>)))
    expect({ shapeName, extra, missing }).toEqual({ shapeName, extra: [], missing: [] })
  }

  const now = 50_000
  const coordKey = sessionKeyOf('local', 'local', 'coord-shape')
  const workerKey = sessionKeyOf('local', 'local', 'worker-shape')
  const coord: SessionSummary = {
    format: 1,
    sessionKey: coordKey,
    sessionId: 'coord-shape',
    provider: 'local',
    client: 'claude-code',
    host: 'local',
    name: 'Coord',
    project: '/repo',
    agent: 'Claude',
    role: 'coordinator',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'running',
    writtenAt: now,
    pid: 100,
    goal: 'Contract check',
    head: null,
    isTurnRunning: true,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['answer', 'type', 'dismiss'] },
  }
  const worker: SessionSummary = {
    ...coord,
    sessionKey: workerKey,
    sessionId: 'worker-shape',
    name: 'Worker',
    role: 'delegate',
    explicitParentKey: coordKey,
    state: 'waiting',
    isTurnRunning: false,
    counts: { needsYou: 2, findings: 1, prs: 1 },
    asks: [
      {
        id: 'q-opt',
        kind: 'question',
        title: 'Choose one?',
        context: 'With options',
        options: ['A', 'B'],
        rec: 'A',
        recReason: 'Best',
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 1000,
        holdsUp: ['Ship'],
        actions: ['A', 'B'],
      },
      {
        id: 'q-open',
        kind: 'question',
        title: 'Open ended?',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 2000,
        holdsUp: [],
        actions: [],
      },
    ],
    findings: [{ id: 'f1', kind: 'issue', title: 'Found issue', detail: 'Details', path: null, at: now - 500 }],
    prs: [
      {
        ref: 'petekp/inbox#1369',
        number: 1369,
        title: 'PR title',
        status: 'Checks passed',
        tone: 'notice',
        actions: ['Open PR'],
        headSha: 'abc123',
        updatedAt: now - 300,
        isBranchOwner: true,
      },
    ],
  }

  const { view } = projectScopedSnapshot({
    scopeId: fleetScopeId(localCatalogId(coordKey)),
    summaries: [coord, worker],
    degraded: [{ provider: 'herdr', host: 'm2', why: 'offline', since: now - 100, affectedSessionKeys: [] }],
    rootKey: coordKey,
    now,
    idOfSessionKey: localCatalogId,
  })

  assertShape(view, 'Inbox')
  expect(view.banners.length).toBeGreaterThan(0)
  for (const b of view.banners) assertShape(b, 'HostBanner')
  for (const g of [...view.askGroups, ...view.findingGroups]) assertShape(g, 'RowGroup')
  expect(view.asks.length).toBe(2)
  expect(view.asks.find(r => r.title === 'Open ended?')?.holdsUpParts).toEqual([])
  expect(view.asks.find(r => r.title === 'Choose one?')?.holdsUpParts[0]?.text).toBe('Holds up Ship')
  expect(view.findings.length).toBe(1)
  for (const row of [...view.asks, ...view.findings]) {
    assertShape(row, 'Row')
    for (const btn of [...row.actions, ...row.shownActions, ...row.allActions]) assertShape(btn, 'Button')
    for (const opt of [...row.options, ...row.allOptions]) assertShape(opt, 'OptionLine')
    for (const span of [
      ...row.titleParts,
      ...row.detailParts,
      ...row.contextParts,
      ...row.holdsUpParts,
      ...row.earlierParts,
    ]) {
      assertShape(span, 'InlineSpan')
    }
  }
  expect(view.statusRows.length).toBeGreaterThan(0)
  for (const s of view.statusRows) {
    assertShape(s, 'StatusLine')
    for (const a of s.actions) assertShape(a, 'StatusAction')
  }
  expect(view.prsBadge).toBeDefined()
  expect(view.prLines.length).toBe(1)
  for (const p of view.prLines) {
    assertShape(p, 'PrLine')
    for (const c of p.controls) assertShape(c, 'PrControl')
  }
})
