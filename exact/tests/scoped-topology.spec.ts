import { expect, test } from 'bun:test'

import { federatedScopedView, findCoordinatorRoots } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import { buildScopeEntries } from '../bridge/scoped-view'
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
