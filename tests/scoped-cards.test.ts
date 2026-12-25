import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk, type SummaryDelegate } from '../core/domain/session-tree'
import type { DegradedSource } from '../core/view/degraded'
import { sessionSentence, sessionsPage, type SessionsPage } from '../core/view/scoped-cards'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'

const keyOf = (id: string) => sessionKeyOf('local', 'host-a', id)

const ask = (id: string, at: number, kind: SummaryAsk['kind'] = 'question'): SummaryAsk => ({
  id,
  kind,
  title: id,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at,
  holdsUp: [],
  actions: [],
})

function session(id: string, parent: string | null, changes: Partial<SessionSummary> = {}): SessionSummary {
  const asks = changes.asks ?? []

  return {
    format: 1,
    sessionKey: keyOf(id),
    sessionId: id,
    provider: 'local',
    client: 'claude-code',
    host: 'host-a',
    name: id,
    project: null,
    agent: 'Claude',
    role: parent === null ? 'standalone' : 'delegate',
    explicitParentKey: parent === null ? null : keyOf(parent),
    nativeParentKey: null,
    state: asks.length > 0 ? 'waiting' : 'running',
    writtenAt: 1_000,
    pid: 1,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: asks.length, findings: 0, prs: 0 },
    asks,
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
    ...changes,
  }
}

type Kept = Pick<SessionsPage, 'folds' | 'order'>
const NOTHING_KEPT: Kept = { folds: new Map(), order: [] }

const helper = (name: string, status: SummaryDelegate['status']) => ({ name, status, summary: null, ref: name })

const terminal = (ref: string, id: string | null, isBlocked: boolean): LiveTerminal => ({
  address: `${ref} ${id}`,
  host: 'host-a',
  ref,
  sessionKey: id === null ? null : keyOf(id),
  isBlocked,
})

const damaged = (id: string): DegradedSource => ({
  provider: 'local',
  host: 'host-a',
  cause: 'damaged',
  why: '',
  since: 1,
  affectedSessionKeys: [keyOf(id)],
})

type Reading = {
  unread?: string[]
  damaged?: string
  replyingTo?: string
  terminals?: LiveTerminal[]
  isOpening?: boolean
}
const pageOf = (summaries: SessionSummary[], kept: Kept = NOTHING_KEPT, o: Reading = {}) =>
  sessionsPage(
    buildScopedView({
      summaries,
      scope: { kind: 'all' },
      unreadSessionKeys: (o.unread ?? []).map(keyOf),
      degradedSources: o.damaged === undefined ? [] : [damaged(o.damaged)],
      terminals: o.terminals,
    }),
    kept.folds,
    kept.order,
    o.replyingTo,
    o.isOpening,
  )

const cardsIn = (page: SessionsPage) => page.sessions.filter(s => s.kind === 'card')
const cardIn = (page: SessionsPage, name: string) => {
  const card = cardsIn(page).find(c => c.name === name)
  if (!card) throw new Error(`No card named ${name}`)
  return card
}
const rowsIn = (page: SessionsPage, name: string) => cardIn(page, name).asks.map(r => r.ask.id)
const openIn = (page: SessionsPage) =>
  cardsIn(page)
    .filter(c => c.isOpen)
    .map(c => c.name)

describe('scoped-cards', () => {
  test('gives every coordinator a card after the one that runs it, and each ask to its nearest coordinator only', () => {
    const page = pageOf([
      session('Harbor', null, { asks: [ask('own', 10), ask('asked in the same reply', 12)] }),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: [ask('cloth', 20), ask('thread', 30, 'task')] }),
      session('Docks', 'Harbor'),
      session('Dock lights', 'Docks'),
      session('Tide alerts', 'Harbor', { asks: [ask('tide', 40)] }),
      session('Atlas', null, { role: 'coordinator', hasCoordinatorLabel: true }),
      session('Trail notes', null, { asks: [ask('trail', 50)] }),
      session('Print shop', null, {
        role: 'coordinator',
        delegates: [{ name: 'proofs', status: 'finished', summary: null }],
      }),
    ])

    expect(cardsIn(page).map(c => [c.name, c.depth, c.branch, c.hasCardsUnder])).toEqual([
      ['Harbor', 0, null, true],
      ['Sails', 1, 'mid', false],
      ['Docks', 1, 'last', false],
      ['Atlas', 0, null, false],
    ])
    expect(cardsIn(page).map(c => c.asks.map(r => r.ask.id))).toEqual([
      ['own', 'asked in the same reply', 'tide'],
      ['cloth', 'thread'],
      [],
      [],
    ])
    expect(cardIn(page, 'Sails').counts).toEqual({ questions: 1, tasks: 1 })
    expect(
      cardsIn(page)
        .filter(c => c.isClear)
        .map(c => c.name),
    ).toEqual(['Docks', 'Atlas'])
    expect(page.sessions.filter(s => s.kind === 'session').map(s => [s.name, s.asks.length])).toEqual([
      ['Trail notes', 1],
      ['Print shop', 0],
    ])
  })

  test('puts what waits first, the coordinators before the other sessions in each half, and moves nothing on show', () => {
    const sessionsWith = (...waiting: string[]) => {
      const asksOf = (name: string) => ({ asks: waiting.includes(name) ? [ask(name, 10)] : [] })
      return [
        session('Atlas', null, { hasCoordinatorLabel: true, ...asksOf('Atlas') }),
        session('Bakery', null, asksOf('Bakery')),
        session('Canal', null),
        session('Drums', 'Canal', { hasCoordinatorLabel: true, ...asksOf('Drums') }),
        session('Ferry', null, asksOf('Ferry')),
      ]
    }
    const namesIn = (page: SessionsPage) => page.sessions.map(s => s.name)
    const idle = pageOf(sessionsWith())

    expect(namesIn(idle)).toEqual(['Atlas', 'Canal', 'Drums', 'Bakery', 'Ferry'])
    expect(namesIn(pageOf(sessionsWith('Drums')))).toEqual(['Canal', 'Drums', 'Atlas', 'Bakery', 'Ferry'])
    expect(namesIn(pageOf(sessionsWith('Ferry')))).toEqual(['Ferry', 'Atlas', 'Canal', 'Drums', 'Bakery'])
    expect(namesIn(pageOf(sessionsWith('Drums', 'Ferry')))).toEqual(['Canal', 'Drums', 'Ferry', 'Atlas', 'Bakery'])
    expect(namesIn(pageOf(sessionsWith('Ferry'), idle))).toEqual(namesIn(idle))
  })

  test('sorts what is on show again as the person comes back to it, once, also while a session is unread', () => {
    const summaries = (...waiting: string[]) =>
      ['Atlas', 'Bakery', 'Ferry'].map((name, i) =>
        session(name, null, {
          asks: waiting.includes(name) ? [ask(`${name} old`, 10), ask(`${name} new`, 20 + i)] : [],
        }),
      )
    const shown = pageOf(summaries('Atlas'))
    const reopened = pageOf(summaries('Ferry'), shown, { isOpening: true, unread: ['Bakery'] })
    const later = pageOf(summaries('Bakery', 'Ferry'), reopened, { unread: ['Atlas'] })
    const namesIn = (page: SessionsPage) => page.sessions.map(s => s.name)

    expect(namesIn(shown)).toEqual(['Atlas', 'Bakery', 'Ferry'])
    expect(namesIn(reopened)).toEqual(['Ferry', 'Atlas', 'Bakery'])
    expect(namesIn(later)).toEqual(namesIn(reopened))
  })

  test('keeps each card folded or open as the person comes back, and sorts the rows in it', () => {
    const shown = pageOf([session('Harbor', null, { asks: [ask('old', 10)] }), session('Tides', 'Harbor')])
    const summaries = [
      session('Harbor', null, { asks: [ask('new', 90), ask('old', 10)] }),
      session('Tides', 'Harbor'),
      session('Anchor', null, { hasCoordinatorLabel: true, asks: [ask('first', 95)] }),
    ]
    const reopened = pageOf(summaries, shown, { isOpening: true })

    expect(cardsIn(reopened).map(c => c.name)).toEqual(['Anchor', 'Harbor'])
    expect(openIn(reopened)).toEqual(['Harbor'])
    expect(rowsIn(reopened, 'Harbor')).toEqual(['new', 'old'])
  })

  test('keeps a line running past the cards nested under a card that has a sibling below', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Docks', 'Harbor'),
      session('Lights', 'Docks'),
      session('Bulbs', 'Lights'),
      session('Sails', 'Harbor'),
      session('Cloth', 'Sails'),
    ])

    expect(cardsIn(page).map(c => [c.name, c.depth, c.ancestorHasMore])).toEqual([
      ['Harbor', 0, []],
      ['Docks', 1, []],
      ['Lights', 2, [true]],
      ['Sails', 1, []],
    ])
  })

  test('opens the first card with rows once every session was read, and no card after that', () => {
    const early = [session('Harbor', null), session('Tide alerts', 'Harbor', { asks: [ask('tide', 10)] })]
    const market = [session('Market', null), session('Permits', 'Market')]
    const reading = pageOf([...early, ...market], NOTHING_KEPT, { unread: ['Permits'] })
    expect(openIn(reading)).toEqual([])
    expect(reading.order).toEqual([])
    expect(cardIn(reading, 'Market').unread).toBe('reading')
    expect(cardIn(reading, 'Market').isClear).toBe(false)

    const first = pageOf([...early, ...market], reading)
    expect(openIn(first)).toEqual(['Harbor'])

    const asked = [session('Market', null), session('Permits', 'Market', { asks: [ask('permit', 99)] })]
    const later = pageOf([...early, ...asked], first)
    expect(openIn(later)).toEqual(['Harbor'])
    expect(cardsIn(later).map(c => c.name)).toEqual(['Harbor', 'Market'])
    expect(cardIn(later, 'Market').counts).toEqual({ questions: 1, tasks: 0 })

    const folded = pageOf([...early, ...asked], {
      ...later,
      folds: new Map([...later.folds, [keyOf('Harbor'), false]]),
    })
    expect(openIn(folded)).toEqual([])
    expect(openIn(pageOf([...early, ...asked], folded))).toEqual([])
  })

  test('opens no card for the first ask to arrive on a page where nothing waited', () => {
    const quiet = pageOf([session('Harbor', null), session('Tide alerts', 'Harbor')])

    expect(
      openIn(pageOf([session('Harbor', null, { asks: [ask('own', 10)] }), session('Tides', 'Harbor')], quiet)),
    ).toEqual([])
  })

  test('adds a new ask after the rows on show, even one that would sort first', () => {
    const shown = pageOf([session('Harbor', null, { asks: [ask('old', 10)] }), session('Tides', 'Harbor')])
    const summaries = [session('Harbor', null, { asks: [ask('new', 90), ask('old', 10)] }), session('Tides', 'Harbor')]

    expect(rowsIn(pageOf(summaries, shown), 'Harbor')).toEqual(['old', 'new'])
    expect(rowsIn(pageOf(summaries), 'Harbor')).toEqual(['new', 'old'])
  })

  test('keeps the rows of a session on show when it starts to run others', () => {
    const asks = [ask('trail', 10)]
    const before = pageOf([session('Trails', null, { asks })])

    expect(openIn(pageOf([session('Trails', null, { asks }), session('Maps', 'Trails')], before))).toEqual(['Trails'])
  })

  test('keeps a coordinator folded when a session with rows moves under it, and opens it for a row with an open reply', () => {
    const asks = [ask('trail', 10)]
    const harbor = [session('Harbor', null), session('Docks', 'Harbor')]
    const before = pageOf([...harbor, session('Trails', null, { asks })])
    const after = [...harbor, session('Trails', 'Harbor', { asks })]

    expect(openIn(pageOf(after, before))).toEqual([])
    expect(openIn(pageOf(after, before, { replyingTo: `scoped:${keyOf('Trails')}/trail` }))).toEqual(['Harbor'])
  })

  test('fills a card for a stopped turn or a dialog, which it neither lists nor counts', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Tides', 'Harbor', { asks: [ask('stopped', 10, 'stop'), ask('allow', 20, 'permission')] }),
    ])

    expect(cardIn(page, 'Harbor').isClear).toBe(false)
    expect(cardIn(page, 'Harbor').counts).toEqual({ questions: 0, tasks: 0 })
    expect(rowsIn(page, 'Harbor')).toEqual([])
  })

  test('puts an agent whose terminal is blocked above every card, unless its session lists its stop or its dialog', () => {
    const page = pageOf(
      [
        session('Harbor', null),
        session('Docks', 'Harbor', { delegates: ['Rope', 'Paint', 'Nets', 'Tar'].map(n => helper(n, 'blocked')) }),
        session('Rope shed', 'Docks', { asks: [ask('allow', 10, 'permission')] }),
        session('Paint shed', 'Docks', { asks: [ask('paint', 10)] }),
        session('Net loft', 'Docks'),
        session('Tar pit', 'Docks', { asks: [ask('halted', 10, 'stop')] }),
        session('Lighthouse', null, { hasCoordinatorLabel: true }),
        session('Buoys', null, { hasCoordinatorLabel: true, asks: [ask('limit', 10, 'stop')] }),
        session('Kites', null),
        session('Oars', 'Harbor', { hasCoordinatorLabel: true }),
        session('Closed', 'Harbor', {
          state: 'ended',
          asks: [ask('left', 10)],
          delegates: [helper('Glue', 'blocked')],
        }),
        session('Sails', null, {
          hasCoordinatorLabel: true,
          delegates: [helper('Cloth', 'blocked'), helper('Thread', 'working'), helper('Pins', 'finished')],
        }),
      ],
      NOTHING_KEPT,
      {
        terminals: [
          terminal('Rope', 'Rope shed', true),
          terminal('Paint', 'Paint shed', true),
          terminal('Nets', 'Net loft', false),
          terminal('Tar', 'Tar pit', true),
          terminal('t9', 'Oars', true),
          terminal('t10', 'Lighthouse', true),
          terminal('t11', 'Buoys', true),
          terminal('t12', 'Kites', true),
          terminal('Thread', null, true),
          terminal('Pins', null, true),
        ],
      },
    )

    expect(page.blockedAgents.map(a => [a.name, a.startedBy, a.opens])).toEqual([
      ['Paint', 'Docks · host-a', keyOf('Paint shed')],
      ['Oars', 'Harbor · host-a', keyOf('Oars')],
      ['Lighthouse', null, keyOf('Lighthouse')],
      ['Thread', 'Sails · host-a', keyOf('Sails')],
      ['Cloth', 'Sails · host-a', keyOf('Sails')],
    ])
    expect(
      cardsIn(page)
        .filter(c => c.isClear)
        .map(c => c.name),
    ).toEqual(['Harbor'])
    expect(cardIn(page, 'Sails').counts).toEqual({ questions: 0, tasks: 0 })
  })

  test("asks each terminal of a helper's name, and the starter only when its machine lists none", () => {
    const rowsWith = (...terminals: LiveTerminal[]) =>
      pageOf(
        [
          session('Docks', null, { delegates: [helper('Rope', 'blocked')] }),
          session('Rope shed', 'Docks'),
          session('Rope loft', 'Docks'),
        ],
        NOTHING_KEPT,
        { terminals },
      ).blockedAgents.map(a => a.opens)

    expect(rowsWith(terminal('Rope', 'Rope shed', false), terminal('Rope', 'Rope loft', true))).toEqual([
      keyOf('Rope loft'),
    ])
    expect(rowsWith(terminal('Rope', 'Rope shed', false))).toEqual([])
    expect(rowsWith({ ...terminal('Rope', null, true), host: 'host-b' })).toEqual([keyOf('Docks')])
  })

  test('gives a helper one row, under the session that runs it, when another session has a helper of its name', () => {
    const page = pageOf(
      [
        session('Docks', null, { delegates: [helper('Rope', 'blocked')] }),
        session('Harbor', null, { delegates: [helper('Rope', 'blocked')] }),
        session('Rope shed', 'Harbor'),
      ],
      NOTHING_KEPT,
      { terminals: [terminal('Rope', 'Rope shed', true)] },
    )

    expect(page.blockedAgents.map(a => [a.name, a.startedBy])).toEqual([['Rope', 'Harbor · host-a']])
  })

  test('notes an unreachable session, or one that cannot be read, on its own card only', () => {
    const cardsWith = (lights: Partial<SessionSummary>, o?: Reading) => {
      const page = pageOf(
        [session('Harbor', null), session('Docks', 'Harbor'), session('Lights', 'Docks', lights)],
        NOTHING_KEPT,
        o,
      )
      return cardsIn(page).map(c => [c.name, c.unread, c.isClear])
    }

    expect(cardsWith({ state: 'unreachable' })).toEqual([
      ['Harbor', null, true],
      ['Docks', 'unreachable', false],
    ])
    expect(cardsWith({}, { damaged: 'Lights' })).toEqual([
      ['Harbor', null, true],
      ['Docks', "can't be read", false],
    ])
  })

  test('tells two coordinators of one name on two machines apart, and names a parent that ended', () => {
    const labelled = { hasCoordinatorLabel: true as const }
    const page = pageOf([
      session('Old quay', null, { state: 'ended' }),
      session('here', 'Old quay', { ...labelled, name: 'Harbor', host: 'local' }),
      session('there', null, { ...labelled, name: 'Harbor' }),
    ])

    expect(cardsIn(page).map(c => [c.sessionKey, c.name, c.origin])).toEqual([
      [keyOf('here'), 'Harbor', 'Parent Old quay (ended)'],
      [keyOf('there'), 'Harbor', 'host-a'],
    ])
  })

  test('says what a session does from its headline, and from its goal before it has one', () => {
    const goal = 'Ship the tide alerts'

    expect(sessionSentence({ head: { title: 'Tides', description: 'Testing the alerts' }, goal })).toBe(
      'Testing the alerts',
    )
    expect(sessionSentence({ head: { title: 'Tides', description: null }, goal })).toBe('Tides')
    expect(sessionSentence({ head: null, goal })).toBe(goal)
    expect(sessionSentence({ head: null, goal: null })).toBe(null)
  })
})
