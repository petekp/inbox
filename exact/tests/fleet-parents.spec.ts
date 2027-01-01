import { expect, mock, setSystemTime, test } from 'bun:test'

import { fixtureSession } from '../tools/fixture-state'
import { closeItem } from '../../core/domain/ledger-close'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { ViewAt } from '../bridge/inbox-projection'
import { findCoordinatorRoots } from '../bridge/coordinator-roots'
import { federatedScopedView } from '../bridge/opened-fleet'
import { localCatalogId } from '../bridge/local-sessions'
import { buildScopeEntries } from '../bridge/scoped-view'
import * as bridgeView from '../bridge/view'
import type { CurrentView } from '../bridge/view'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { readSession } from '../../core/remote/herdr-read'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { SCOPE_ALL_ID, fleetScopeId } from '../view-limits'

const readCurrentView = bridgeView.currentView
let publishedView: CurrentView | null = null
mock.module('../bridge/view', () => ({
  ...bridgeView,
  currentView: (...args: Parameters<typeof readCurrentView>) =>
    publishedView ? Promise.resolve(publishedView) : readCurrentView(...args),
}))

const herdrBindings = (list: readonly { id: string; session: string }[]) => (id: string) => {
  const found = list.find(e => e.id === id)
  return (
    found && {
      binding: {
        source: 'herdr' as const,
        socket: 's',
        appHome: '/app',
        session: found.session,
        terminal: `t-${found.session}`,
      },
      discoveryOrder: list.indexOf(found),
    }
  )
}

const inDiscoveryOrder =
  <B>(bindings: ReadonlyMap<string, B>) =>
  (id: string) => {
    const binding = bindings.get(id)
    return binding && { binding, discoveryOrder: [...bindings.keys()].indexOf(id) }
  }

type State = 'active' | 'waiting' | 'ended' | 'disconnected' | 'unsupported'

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

test('the Fleet picker lists no ended root whose live members the session tree moves out, as opening it would show none', () => {
  const root = entry('s-root', 'ended')
  const child = entry('s-child', 'waiting', 2)
  const peer = entry('s-peer', 'active')
  const meta = new Map([
    [root.id, claims('coordinator')],
    [child.id, claims('coordinator', ['s-root'])],
    [peer.id, claims('coordinator', ['s-root'])],
  ])

  expect(findCoordinatorRoots([root, child, peer], meta, herdrBindings([root, child, peer]))).toEqual([])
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

  expect(findCoordinatorRoots(domainEntryList, domainMeta, herdrBindings(domainEntryList))).toEqual([])
  domainMeta.set(childId, {
    role: 'coordinator' as const,
    labels: ['s-coord'],
    herdr: null,
    domain: 'inbox',
  })
  const domainRoots = findCoordinatorRoots(domainEntryList, domainMeta, herdrBindings(domainEntryList))
  expect(domainRoots).toContainEqual({
    catalogId: coordId,
    name: 'Coordinator',
    asks: 3,
    state: 'waiting',
    attention: 'Asks 3',
    fresh: true,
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

test('the Fleet picker counts no asks of a member that ended, disconnected or runs an unsupported Inbox, as the opened Fleet draws it with none', () => {
  const root = entry('s-root', 'active')
  const live = entry('s-live', 'active')
  const ended = entry('s-ended', 'ended', 2)
  const offline = entry('s-offline', 'disconnected', 1)
  const unsupported = entry('s-old', 'unsupported', 1)
  const all = [root, live, ended, offline, unsupported]
  const meta = new Map([
    [root.id, claims('coordinator')],
    [live.id, claims('coordinator', ['s-root'])],
    [ended.id, claims('coordinator', ['s-root'])],
    [offline.id, claims('coordinator', ['s-root'])],
    [unsupported.id, claims('coordinator', ['s-root'])],
  ])

  expect(findCoordinatorRoots(all, meta, herdrBindings(all))).toEqual([
    { catalogId: root.id, name: 's-root', asks: 0, state: 'active', attention: '', fresh: true },
  ])
})

test('the Fleet picker finds a Herdr parent as the opened Fleet does: no bare id of another kind of session, and a full key in full', () => {
  const localKey = 'local:host-a:s-local'
  const local = { ...entry('s-local', 'active'), id: localCatalogId(localKey) }
  const summary = { sessionKey: localKey, role: 'coordinator' as const, explicitParentKey: null }
  const byBareId = entry('s-bare', 'active')
  const root = entry('s-root', 'active')
  const byGoneMachine = entry('s-gone', 'active')
  const herdr = [byBareId, root, byGoneMachine]
  const meta = new Map([
    [byBareId.id, claims('coordinator', ['s-local'])],
    [root.id, claims('coordinator')],
    [byGoneMachine.id, claims('coordinator', ['herdr:gone-machine:s-root'])],
  ])

  const roots = findCoordinatorRoots([local, ...herdr], meta, herdrBindings(herdr), id =>
    id === local.id ? ({ ...summary } as never) : undefined,
  )

  expect(roots).toEqual([])
})

test('the Fleet picker counts a live child’s asks on its coordinator, and the Fleet’s scope entry carries them', () => {
  const coord = entry('s-coord', 'active')
  const child = entry('s-child', 'waiting', 2)
  const meta = new Map([
    [coord.id, claims('coordinator')],
    [child.id, claims('coordinator', ['s-coord'])],
  ])

  const roots = findCoordinatorRoots([coord, child], meta, herdrBindings([coord, child]))
  const scopeEntries = buildScopeEntries([coord, child], roots)

  expect(roots).toEqual([
    { catalogId: coord.id, name: 's-coord', asks: 2, state: 'waiting', attention: 'Asks 2', fresh: true },
  ])
  expect(scopeEntries[1]).toMatchObject({ name: 's-coord', asks: 2 })
})

test('a terminal address names the live session on it, not one that ended there, in the picker and the opened Fleet', async () => {
  const live = entry('s-live', 'active')
  const child = entry('s-child', 'waiting', 1)
  const ended = entry('s-ended', 'ended')
  const binding = (session: string, terminal: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
  })
  const bindings = new Map([
    [live.id, binding('s-live', 't1')],
    [child.id, binding('s-child', 't2')],
    [ended.id, binding('s-ended', 't1')],
  ])
  const metaById = new Map([
    [live.id, claims('coordinator')],
    [child.id, claims('coordinator', ['t1'])],
    [ended.id, claims('coordinator')],
  ])
  const herdrEntries = new Map(
    [live, child, ended].flatMap(e => {
      const found = bindings.get(e.id)
      return found ? [[e.id, { binding: found, entry: e }] as const] : []
    }),
  )

  const roots = findCoordinatorRoots([live, child, ended], metaById, inDiscoveryOrder(bindings))
  const fleet = await federatedScopedView({
    ...{ scopeId: fleetScopeId(live.id), mode: 'desktop', herdrEntries, metaById, terminals: [] },
    now: 20_000,
  })

  expect(roots.map(r => r.catalogId)).toEqual([live.id])
  expect(fleet.statusRows.map(r => r.title)).toContain('s-child')
})

test('a delegate whose labelled terminal now holds only an ended session goes to the live coordinator of its domain, as its asks do', async () => {
  const gone = entry('s-gone', 'ended')
  const live = entry('s-live', 'active')
  const worker = entry('s-worker', 'waiting', 1)
  const lead = entry('s-lead', 'active')
  const binding = (session: string, terminal: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal },
  })
  const bindings = new Map([
    [gone.id, binding('s-gone', 't1')],
    [live.id, binding('s-live', 't3')],
    [worker.id, binding('s-worker', 't2')],
    [lead.id, binding('s-lead', 't4')],
  ])
  const metaById = new Map([
    [gone.id, { ...claims('coordinator'), domain: 'inbox' }],
    [live.id, { ...claims('coordinator'), domain: 'inbox' }],
    [worker.id, parentClaims({ labels: { 'inbox.parent': 't1', 'fleet.domain': 'inbox' } })],
    [lead.id, claims('coordinator', ['s-live'])],
  ])
  const sessions = [gone, live, worker, lead]
  const herdrEntries = new Map(
    sessions.flatMap(e => {
      const found = bindings.get(e.id)
      return found ? [[e.id, { binding: found, entry: e }] as const] : []
    }),
  )

  const roots = findCoordinatorRoots(sessions, metaById, inDiscoveryOrder(bindings))
  const fleet = await federatedScopedView({
    ...{ scopeId: fleetScopeId(live.id), mode: 'desktop', herdrEntries, metaById, terminals: [] },
    now: 20_000,
  })

  expect(roots.map(r => [r.catalogId, r.asks])).toEqual([[live.id, 1]])
  expect(fleet.statusRows.map(r => r.title)).toContain('s-worker')
})

test('a label on a connected machine names the session running at the bare address before one that ended at the machine’s address', async () => {
  const live = entry('s-live', 'active')
  const gone = entry('s-gone', 'ended')
  const worker = entry('s-worker', 'waiting', 1)
  const lead = entry('s-lead', 'active')
  const binding = (session: string, terminal: string, machine?: string) => ({
    ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal, machine },
  })
  const bindings = new Map([
    [live.id, binding('s-live', 't0')],
    [gone.id, binding('s-gone', 'box/t0', 'box')],
    [worker.id, binding('s-worker', 'box/t2', 'box')],
    [lead.id, binding('s-lead', 't4')],
  ])
  const metaById = new Map([
    [live.id, claims('coordinator')],
    [gone.id, claims('coordinator')],
    [worker.id, parentClaims({ labels: { 'inbox.parent': 't0' }, parent: 't0' })],
    [lead.id, claims('coordinator', ['s-live'])],
  ])
  const sessions = [live, gone, worker, lead]

  const roots = findCoordinatorRoots(sessions, metaById, inDiscoveryOrder(bindings))

  expect(roots.map(r => [r.catalogId, r.asks])).toEqual([[live.id, 1]])
})

test('All names a live Herdr session whose published inbox says its host is not reading presses', async () => {
  const lead = entry('s-lead', 'active')
  const binding = { source: 'herdr' as const, socket: 's', appHome: '/app', session: 's-lead', terminal: 't-s-lead' }
  const source = {
    host: 'claude-code' as const,
    agent: 'Claude',
    sessionId: 's-lead',
    terminal: 't-s-lead',
    writtenAt: 10_000,
  }
  const read = readSession(JSON.stringify({ ...herdrEnvelope(source, emptySession()), isNotTakingPresses: true }))
  if (read.is !== 'read') throw new Error('the published inbox did not read')
  const published = {
    ...{ binding, projectFolder: 'inbox', canPublish: true, session: read.session, envelope: read.envelope },
    ...{ view: sessionView(read.session, 10_000, 0), versions: new Map(), allowed: new Map() },
    snapshot: { points: { sessions: [], rows: [] }, asks: [], findings: [] },
  }
  publishedView = published as unknown as CurrentView

  try {
    const all = await federatedScopedView({
      ...{ scopeId: SCOPE_ALL_ID, mode: 'desktop', metaById: new Map(), terminals: [], now: 10_000 },
      herdrEntries: new Map([[lead.id, { binding, entry: lead }]]),
    })
    expect(all.banners.filter(b => b.id === 'not-taking-presses').map(b => b.title)).toEqual([
      "s-lead isn't picking up what you press here.",
    ])
  } finally {
    publishedView = null
  }
})

test('All keeps a row just dismissed in its place, but none of a session whose clock is unknown', async () => {
  const now = Date.now()
  const lead = entry('s-lead', 'active')
  const session = fixtureSession(now)
  const [item] = session.ledger.items
  if (!item) throw new Error('the fixture asks nothing')
  const statesAt = async (clock: number, isClockKnown: boolean) => {
    const asked = { ...session.ledger, items: [item], closed: [], closedFindings: [] }
    const ledger = closeItem(asked, item.id, { how: 'dismissed', outcome: 'dismissed' }, clock)
    const viewAt: ViewAt = (at, holds) => sessionView({ ...session, ledger }, at, SETTLED_MS, holds)
    publishedView = {
      ...{ binding: herdrBinding('s-lead'), projectFolder: 'inbox', canPublish: true, isClockKnown, session, viewAt },
      ...{ view: viewAt(clock, { ...NO_HOLDS, shownSince: clock }), versions: new Map(), allowed: new Map() },
      envelope: { host: 'claude-code', agent: 'Claude', sessionId: 's-lead', writtenAt: clock },
      snapshot: { serverNow: clock, points: { sessions: [], rows: [] }, asks: [], findings: [] },
    } as unknown as CurrentView
    const all = await federatedScopedView({
      ...{ scopeId: SCOPE_ALL_ID, mode: 'desktop', metaById: new Map(), terminals: [], now },
      ...{ herdrEntries: herdrMap([lead]), viewer: `clock-${isClockKnown}` },
    })
    return all.asks.filter(r => r.state === 'settled').map(r => r.feedback)
  }

  setSystemTime(now)
  try {
    const threeHoursAgo = now - 3 * 3_600_000
    expect(await statesAt(threeHoursAgo, true)).toEqual(['Dismissed'])
    expect(await statesAt(threeHoursAgo, false)).toEqual([])
  } finally {
    setSystemTime()
    publishedView = null
  }
})

const herdrBinding = (session: string) => ({
  ...{ source: 'herdr' as const, socket: 's', appHome: '/app', session, terminal: `t-${session}` },
})
const herdrMap = (list: ReturnType<typeof entry>[]) =>
  new Map(list.map(e => [e.id, { binding: herdrBinding(e.session), entry: e }] as const))
const terminalsFor = (list: ReturnType<typeof entry>[]) =>
  list.map(e => ({ address: `t-${e.session}`, state: 'live', labels: {} }))

test('the Fleet picker breaks a parent cycle at the session the opened Fleet breaks it at', async () => {
  const first = entry('s-a', 'active')
  const second = entry('s-b', 'active')
  const both = [first, second]
  const metaById = new Map([
    [first.id, claims('coordinator', ['t-s-b'])],
    [second.id, claims('coordinator', ['t-s-a'])],
  ])

  const roots = findCoordinatorRoots(both, metaById, herdrBindings(both))
  expect(roots).toHaveLength(1)
  const root = roots[0]
  if (!root) throw new Error('the picker listed no Fleet')
  const fleet = await federatedScopedView({
    ...{ scopeId: fleetScopeId(root.catalogId), mode: 'desktop', herdrEntries: herdrMap(both), metaById },
    ...{ terminals: terminalsFor(both), now: 20_000 },
  })

  expect(fleet.statusRows.map(r => r.title)).toEqual(expect.arrayContaining(['s-a', 's-b']))
})

test('the Fleet picker and the opened Fleet give a domain’s delegate to the coordinator Herdr lists last', async () => {
  const early = entry('s-early', 'active')
  const late = entry('s-late', 'active')
  const worker = entry('s-worker', 'waiting', 1)
  const lead = entry('s-lead', 'active')
  const metaById = new Map([
    [early.id, { ...claims('coordinator'), domain: 'inbox' }],
    [late.id, { ...claims('coordinator'), domain: 'inbox' }],
    [worker.id, parentClaims({ labels: { 'fleet.domain': 'inbox' } })],
    [lead.id, claims('coordinator', ['t-s-late'])],
  ])
  const terminals = terminalsFor([early, worker, late, lead])

  const listed = [early, late, worker, lead]
  const roots = findCoordinatorRoots(listed, metaById, herdrBindings(listed), undefined, terminals)
  const fleet = await federatedScopedView({
    ...{
      scopeId: fleetScopeId(late.id),
      mode: 'desktop',
      herdrEntries: herdrMap([late, worker, early, lead]),
      metaById,
    },
    ...{ terminals, now: 20_000 },
  })

  expect(roots.map(r => [r.catalogId, r.asks])).toEqual([[late.id, 1]])
  expect(fleet.statusRows.map(r => r.title)).toContain('s-worker')
})
