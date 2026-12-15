import { expect, test } from 'bun:test'

import { findCoordinatorRoots } from '../bridge/coordinator-roots'
import { federatedScopedView } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import { buildScopeEntries } from '../bridge/scoped-view'
import type { ParentClaims } from '../../core/remote/session-parent'
import { fleetScopeId } from '../view-limits'

type State = 'active' | 'waiting' | 'ended' | 'disconnected'

function entry(session: string, state: State, asks = 0) {
  return {
    ...{ id: localCatalogId(`herdr:local:${session}`), session, name: session, project: 'inbox', location: 'local' },
    ...{ host: 'local', agent: 'Claude', state, reason: state === 'disconnected' ? 'Offline' : '', asks },
    ...{ attention: asks > 0 ? `Asks ${asks}` : '', fresh: true, readOnly: false, duplicate: false },
  }
}

const claims = (role: ParentClaims['role'], labels: string[] = []): ParentClaims => ({
  role,
  labels,
  herdr: null,
  domain: null,
})

test('the Fleet picker lists no ended root whose live members the session tree moves out, as opening it would show none', () => {
  const root = entry('s-root', 'ended')
  const child = entry('s-child', 'waiting', 2)
  const peer = entry('s-peer', 'active')
  const meta = new Map([
    [root.id, claims('coordinator')],
    [child.id, claims('coordinator', ['s-root'])],
    [peer.id, claims('coordinator', ['s-root'])],
  ])

  expect(findCoordinatorRoots([root, child, peer], meta, new Map())).toEqual([])
})

test('a Fleet keeps a child whose inbox.parent names a session no one knows, by its fleet.parent label', async () => {
  const supervisor = entry('s-super', 'disconnected')
  const child = entry('s-child', 'disconnected', 1)
  const binding = (session: string, terminal: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
  })
  const herdrEntries = new Map([
    [supervisor.id, { binding: binding('s-super', 't1'), entry: supervisor }],
    [child.id, { binding: binding('s-child', 't9'), entry: child }],
  ])
  const metaById = new Map([
    [supervisor.id, claims('coordinator')],
    [child.id, claims('coordinator', ['herdr:local:gone', 't1'])],
  ])

  const fleet = await federatedScopedView({
    ...{ scopeId: fleetScopeId(supervisor.id), mode: 'desktop', herdrEntries, metaById, terminals: [] },
    now: 20_000,
  })

  expect(fleet.statusRows.map(r => r.title)).toContain('s-child')
})

test('Exact federation honors fleet.parent and regroups domain delegates onto the live coordinator', async () => {
  const now = 20_000
  const coordId = localCatalogId('herdr:host-a:s-coord')
  const endedCoordId = localCatalogId('herdr:host-a:s-ended-coord')
  const childId = localCatalogId('herdr:host-a:s-child-domain')

  const coordEntry = {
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
  }
  const endedEntry = {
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
  }
  const childEntry = {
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
  }
  const domainEntryList = [coordEntry, endedEntry, childEntry]

  const domainMeta = new Map<string, ParentClaims>([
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
        entry: { ...endedEntry, asks: 0 },
      },
    ],
    [
      coordId,
      {
        binding: { source: 'herdr' as const, socket: 's', appHome: '/app', session: 's-coord', terminal: 't-coord' },
        entry: { ...coordEntry, state: 'disconnected' as const, reason: 'Offline' },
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
        entry: { ...childEntry, state: 'disconnected' as const, reason: 'Offline' },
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

test('a child whose inbox.parent names an ended session sits under its fleet.parent, where its asks go', () => {
  const ended = entry('s-old', 'ended')
  const live = entry('s-live', 'active')
  const child = entry('s-child', 'waiting', 2)
  const meta = new Map([
    [ended.id, claims('coordinator')],
    [live.id, claims('coordinator')],
    [child.id, claims('coordinator', ['s-old', 's-live'])],
  ])

  expect(findCoordinatorRoots([ended, live, child], meta, new Map()).map(r => [r.catalogId, r.asks])).toEqual([
    [live.id, 2],
  ])
})
