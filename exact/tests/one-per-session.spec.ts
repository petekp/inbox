import { expect, test } from 'bun:test'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import { findCoordinatorRoots } from '../bridge/coordinator-roots'
import { federatedScopedView } from '../bridge/federation'
import { localCatalogId } from '../bridge/local-sessions'
import { fleetScopeId } from '../view-limits'

const inDiscoveryOrder =
  <B>(bindings: ReadonlyMap<string, B>) =>
  (id: string) => {
    const binding = bindings.get(id)
    return binding && { binding, discoveryOrder: [...bindings.keys()].indexOf(id) }
  }

type State = 'active' | 'waiting' | 'ended' | 'disconnected' | 'unsupported' | 'unavailable'

function entry(session: string, state: State, asks = 0) {
  return {
    ...{ id: localCatalogId(`herdr:local:${session}`), session, name: session, project: 'inbox', location: 'local' },
    ...{ host: 'local', agent: 'Claude', state, reason: state === 'disconnected' ? 'Offline' : '', asks },
    ...{ attention: asks > 0 ? `Asks ${asks}` : '', fresh: true, readOnly: false, duplicate: false },
  }
}

const claims = (role: 'coordinator' | 'delegate', labels: string[] = []): ParentClaims => ({
  role,
  labels,
  herdr: null,
  domain: null,
})

test('a session listed twice, ended in its old terminal and live in a new one, is the live entry in the picker and the opened Fleet', async () => {
  const live = { ...entry('s-coord', 'active'), id: 'herdr-coord-t2' }
  const ended = { ...entry('s-coord', 'ended'), id: 'herdr-coord-t1' }
  const child = entry('s-child', 'waiting', 1)
  const binding = (session: string, terminal: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
  })
  const bindings = new Map([
    [live.id, binding('s-coord', 't2')],
    [ended.id, binding('s-coord', 't1')],
    [child.id, binding('s-child', 't3')],
  ])
  const metaById = new Map([
    [live.id, claims('coordinator')],
    [ended.id, claims('coordinator')],
    [child.id, claims('coordinator', ['s-coord'])],
  ])
  const herdrEntries = new Map(
    [live, child, ended].flatMap(e => {
      const found = bindings.get(e.id)
      return found ? [[e.id, { binding: found, entry: e }] as const] : []
    }),
  )

  const roots = findCoordinatorRoots([child, live, ended], metaById, inDiscoveryOrder(bindings))
  const fleet = await federatedScopedView({
    ...{ scopeId: fleetScopeId(live.id), mode: 'desktop', herdrEntries, metaById, terminals: [] },
    now: 20_000,
  })

  expect(roots.map(r => [r.catalogId, r.asks])).toEqual([[live.id, 1]])
  expect(fleet.statusRows.map(r => r.title)).toContain('s-child')
})

test('a session that ended in two terminals stands as the one found last, in the picker and the opened Fleet', async () => {
  const coordA = entry('s-a', 'active')
  const coordB = entry('s-b', 'active')
  const inT1 = { ...entry('s-old', 'ended'), id: 'herdr-old-t1' }
  const inT2 = { ...entry('s-old', 'ended'), id: 'herdr-old-t2' }
  const child = entry('s-child', 'waiting', 1)
  const binding = (session: string, terminal: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
  })
  const bindings = new Map([
    [coordA.id, binding('s-a', 'ta')],
    [coordB.id, binding('s-b', 'tb')],
    [inT1.id, binding('s-old', 't1')],
    [inT2.id, binding('s-old', 't2')],
    [child.id, binding('s-child', 't3')],
  ])
  const metaById = new Map([
    [coordA.id, claims('coordinator')],
    [coordB.id, claims('coordinator')],
    [inT1.id, claims('coordinator', ['s-a'])],
    [inT2.id, claims('coordinator', ['s-b'])],
    [child.id, claims('coordinator', ['s-old'])],
  ])
  const herdrEntries = new Map(
    [coordA, coordB, inT1, inT2, child].flatMap(e => {
      const found = bindings.get(e.id)
      return found ? [[e.id, { binding: found, entry: e }] as const] : []
    }),
  )

  const roots = findCoordinatorRoots([child, coordA, coordB, inT2, inT1], metaById, inDiscoveryOrder(bindings))
  const fleet = await federatedScopedView({
    ...{ scopeId: fleetScopeId(coordB.id), mode: 'desktop', herdrEntries, metaById, terminals: [] },
    now: 20_000,
  })

  expect(roots.map(r => [r.catalogId, r.asks])).toEqual([[coordB.id, 1]])
  expect(fleet.statusRows.map(r => r.title)).toContain('s-child')
})

test('a child labelled only with its parent is a delegate, so the picker lists no Fleet for its parent', () => {
  const coord = entry('s-coord', 'active')
  const child = entry('s-child', 'waiting', 1)
  const binding = (session: string, terminal: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
  })
  const bindings = new Map([
    [coord.id, binding('s-coord', 't1')],
    [child.id, binding('s-child', 't2')],
  ])
  const metaById = new Map([
    [coord.id, parentClaims({ labels: {} })],
    [child.id, parentClaims({ labels: { 'inbox.parent': 's-coord' } })],
  ])

  expect(findCoordinatorRoots([coord, child], metaById, inDiscoveryOrder(bindings))).toEqual([])
})

test('an unlabelled supervisor without inbox.session does not produce a Fleet in the session list', () => {
  const supervisor = { ...entry('', 'unavailable'), id: 'herdr-unlabelled', name: 'Supervisor' }
  const child = entry('s-child', 'waiting', 1)
  const bindings = new Map([
    [
      supervisor.id,
      {
        binding: { source: 'herdr' as const, socket: 's', appHome: '/app', session: '', terminal: 't1' },
        discoveryOrder: 0,
        hasInbox: false,
      },
    ],
    [
      child.id,
      {
        binding: { source: 'herdr' as const, socket: 's', appHome: '/app', session: 's-child', terminal: 't2' },
        discoveryOrder: 1,
        hasInbox: true,
      },
    ],
  ])
  const metaById = new Map([
    [supervisor.id, claims('coordinator')],
    [child.id, claims('coordinator', ['t1'])],
  ])

  expect(findCoordinatorRoots([supervisor, child], metaById, id => bindings.get(id))).toEqual([])
})
