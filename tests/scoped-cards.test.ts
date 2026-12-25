import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk, type SummaryDelegate } from '../core/domain/session-tree'
import type { DegradedSource } from '../core/view/degraded'
import {
  sessionSentence,
  sessionsPage,
  shownIn,
  type CardRow,
  type SessionCard,
  type SessionsPage,
  type ShownOrder,
} from '../core/view/scoped-cards'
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
  alwaysShown?: ReadonlySet<string>
  terminals?: LiveTerminal[]
  isOpening?: boolean
}
const pageOf = (summaries: SessionSummary[], shown: ShownOrder = [], o: Reading = {}) =>
  sessionsPage(
    buildScopedView({
      summaries,
      scope: { kind: 'all' },
      unreadSessionKeys: (o.unread ?? []).map(keyOf),
      degradedSources: o.damaged === undefined ? [] : [damaged(o.damaged)],
      terminals: o.terminals,
    }),
    shown,
    o.alwaysShown,
    o.isOpening,
  )

const everyCard = (cards: readonly SessionCard[]): SessionCard[] => cards.flatMap(c => [c, ...everyCard(c.cards)])
const cardIn = (page: SessionsPage, name: string) => {
  const card = everyCard(page.cards).find(c => c.name === name)
  if (!card) throw new Error('No card named ' + name)
  return card
}
const wordOf = (r: CardRow) => (r.is === 'ask' ? r.row.ask.id : r.agent.title)
const rowsIn = (page: SessionsPage, name: string) => cardIn(page, name).rows.map(wordOf)
const namesIn = (page: SessionsPage) => page.cards.map(c => c.name)
const asksOf = (...ids: string[]) => ids.map((id, i) => ask(id, 10 + i))

describe('scoped-cards', () => {
  test('nests each coordinator in the card of the one that runs it, and gives each ask to its nearest coordinator only', () => {
    const page = pageOf([
      session('Harbor', null, { asks: [ask('own', 10)] }),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: [ask('cloth', 20), ask('thread', 30, 'task')] }),
      session('Tide alerts', 'Harbor', { asks: [ask('tide', 40)] }),
      session('Atlas', null, { role: 'coordinator', hasCoordinatorLabel: true }),
      session('Trail notes', null, { asks: [ask('trail', 50)] }),
      session('Print shop', null, {
        role: 'coordinator',
        delegates: [{ name: 'proofs', status: 'finished', summary: null }],
      }),
    ])

    expect(page.cards.map(c => [c.name, c.kind, c.cards.map(n => n.name)])).toEqual([
      ['Harbor', 'coordinator', ['Sails']],
      ['Trail notes', 'session', []],
      ['Atlas', 'coordinator', []],
      ['Print shop', 'session', []],
    ])
    expect(everyCard(page.cards).map(c => [c.name, c.rows.map(wordOf)])).toEqual([
      ['Harbor', ['own', 'tide']],
      ['Sails', ['cloth', 'thread']],
      ['Trail notes', ['trail']],
      ['Atlas', []],
      ['Print shop', []],
    ])
  })

  test('shows three rows of a card and says how many more there are, with a row that must always show past them', () => {
    const asks = asksOf('first', 'second', 'third', 'fourth', 'fifth')
    const summaries = [session('Harbor', null, { asks }), session('Tides', 'Harbor')]
    const page = pageOf(summaries)
    const hidden = asks.map(a => a.id).find(id => !rowsIn(page, 'Harbor').includes(id))
    const alwaysShown = new Set(['scoped:' + keyOf('Harbor') + '/' + hidden])
    const past = pageOf(summaries, [], { alwaysShown })

    expect([rowsIn(page, 'Harbor').length, cardIn(page, 'Harbor').moreCount]).toEqual([3, 2])
    expect(rowsIn(past, 'Harbor')).toEqual([...rowsIn(page, 'Harbor'), hidden ?? ''])
    expect(cardIn(past, 'Harbor').moreCount).toBe(1)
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
    const idle = pageOf(sessionsWith())

    expect(namesIn(idle)).toEqual(['Atlas', 'Canal', 'Bakery', 'Ferry'])
    expect(namesIn(pageOf(sessionsWith('Drums')))).toEqual(['Canal', 'Atlas', 'Bakery', 'Ferry'])
    expect(namesIn(pageOf(sessionsWith('Ferry')))).toEqual(['Ferry', 'Atlas', 'Canal', 'Bakery'])
    expect(namesIn(pageOf(sessionsWith('Drums', 'Ferry')))).toEqual(['Canal', 'Ferry', 'Atlas', 'Bakery'])
    expect(namesIn(pageOf(sessionsWith('Ferry'), idle.order))).toEqual(namesIn(idle))
  })

  test('puts the nested coordinators with something waiting first in their card', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Anchors', 'Harbor', { hasCoordinatorLabel: true }),
      session('Sails', 'Harbor', { hasCoordinatorLabel: true }),
      session('Cloth', 'Sails', { asks: asksOf('cloth') }),
    ])

    expect(cardIn(page, 'Harbor').cards.map(c => c.name)).toEqual(['Sails', 'Anchors'])
  })

  test('sorts what is on show again as the person comes back to it, once, also while a session is unread', () => {
    const summaries = (...waiting: string[]) =>
      ['Atlas', 'Bakery', 'Ferry'].map((name, i) =>
        session(name, null, {
          asks: waiting.includes(name) ? [ask(name + ' old', 10), ask(name + ' new', 20 + i)] : [],
        }),
      )
    const shown = pageOf(summaries('Atlas'))
    const reopened = pageOf(summaries('Ferry'), shown.order, { isOpening: true, unread: ['Bakery'] })
    const later = pageOf(summaries('Bakery', 'Ferry'), reopened.order, { unread: ['Atlas'] })

    expect(namesIn(shown)).toEqual(['Atlas', 'Bakery', 'Ferry'])
    expect(namesIn(reopened)).toEqual(['Ferry', 'Atlas', 'Bakery'])
    expect(namesIn(later)).toEqual(namesIn(reopened))
  })

  test('keeps no order until every session was read', () => {
    const summaries = [session('Harbor', null, { asks: asksOf('own') }), session('Permits', 'Harbor')]
    const reading = pageOf(summaries, [], { unread: ['Permits'] })

    expect([reading.order, cardIn(reading, 'Harbor').unread]).toEqual([[], 'reading'])
    const read = pageOf(summaries)
    expect(read.order).toEqual(shownIn(read.cards))
  })

  test('adds a new ask after the rows on show, counts it once three show, and sorts it in as the person comes back', () => {
    const withAsks = (...asks: SummaryAsk[]) => [session('Harbor', null, { asks }), session('Tides', 'Harbor')]
    const shown = pageOf(withAsks(ask('old', 10)))
    const added = withAsks(ask('new', 90), ask('old', 10))
    const full = pageOf(withAsks(...asksOf('a', 'b', 'c')))
    const over = pageOf(withAsks(...asksOf('a', 'b', 'c'), ask('newest', 90)), full.order)

    expect(rowsIn(pageOf(added, shown.order), 'Harbor')).toEqual(['old', 'new'])
    expect(rowsIn(pageOf(added, shown.order, { isOpening: true }), 'Harbor')).toEqual(['new', 'old'])
    expect(rowsIn(over, 'Harbor')).toEqual(rowsIn(full, 'Harbor'))
    expect(cardIn(over, 'Harbor').moreCount).toBe(1)
  })

  test('gives a row that left and came back, as when a press on it failed, the place it had', () => {
    const withAsks = (...asks: SummaryAsk[]) => [session('Harbor', null, { asks }), session('Tides', 'Harbor')]
    const [a, b, c, d] = asksOf('a', 'b', 'c', 'd')
    if (!a || !b || !c || !d) throw new Error('an ask is missing')
    const full = pageOf(withAsks(a, b, c, d))
    const [first, ...others] = rowsIn(full, 'Harbor')
    const left = pageOf(withAsks(...[a, b, c, d].filter(({ id }) => id !== first)), full.order)
    const back = pageOf(withAsks(a, b, c, d), left.order)

    expect(rowsIn(left, 'Harbor').slice(0, 2)).toEqual(others)
    expect(rowsIn(back, 'Harbor')).toEqual(rowsIn(full, 'Harbor'))
  })

  test('lists a stopped turn and an open dialog before the questions of a card', () => {
    const page = pageOf([
      session('Harbor', null, { asks: [ask('own', 90)] }),
      session('Tides', 'Harbor', { asks: [ask('stopped', 10, 'stop'), ask('allow', 20, 'permission')] }),
    ])

    expect(rowsIn(page, 'Harbor').toSorted()).toEqual(['allow', 'own', 'stopped'])
    expect(rowsIn(page, 'Harbor').at(-1)).toBe('own')
  })

  test('lists an agent whose terminal is blocked in the card that holds its session, unless its session lists its stop or its dialog', () => {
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
      [],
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
    const agents = everyCard(page.cards).flatMap(c =>
      c.rows.flatMap(r => (r.is === 'agent' ? [[c.name, r.agent.title, r.agent.startedBy?.name, r.agent.opens]] : [])),
    )

    expect(agents).toEqual([
      ['Docks', 'Paint waits in its terminal', 'Docks · host-a', keyOf('Paint shed')],
      ['Oars', 'Oars waits in its terminal', 'Harbor · host-a', keyOf('Oars')],
      ['Lighthouse', 'Lighthouse waits in its terminal', undefined, keyOf('Lighthouse')],
      ['Sails', 'Thread waits in its terminal', 'Sails · host-a', keyOf('Sails')],
      ['Sails', 'Cloth is blocked', 'Sails · host-a', keyOf('Sails')],
    ])
    expect(rowsIn(page, 'Docks')).toHaveLength(3)
    expect(cardIn(page, 'Docks').moreCount).toBe(1)
  })

  test("asks each terminal of a helper's name, and the starter only when its machine lists none", () => {
    const rowsWith = (...terminals: LiveTerminal[]) =>
      cardIn(
        pageOf(
          [
            session('Docks', null, { delegates: [helper('Rope', 'blocked')] }),
            session('Rope shed', 'Docks'),
            session('Rope loft', 'Docks'),
          ],
          [],
          { terminals },
        ),
        'Docks',
      ).rows.map(r => (r.is === 'agent' ? r.agent.opens : null))

    expect(rowsWith(terminal('Rope', 'Rope shed', false), terminal('Rope', 'Rope loft', true))).toEqual([
      keyOf('Rope loft'),
    ])
    expect(rowsWith(terminal('Rope', 'Rope shed', false))).toEqual([])
    expect(rowsWith({ ...terminal('Rope', null, true), host: 'host-b' })).toEqual([keyOf('Docks')])
  })

  test('gives a helper one row, in the card of the session that runs it, when another session has a helper of its name', () => {
    const page = pageOf(
      [
        session('Docks', null, { delegates: [helper('Rope', 'blocked')] }),
        session('Harbor', null, { delegates: [helper('Rope', 'blocked')] }),
        session('Rope shed', 'Harbor'),
      ],
      [],
      { terminals: [terminal('Rope', 'Rope shed', true)] },
    )

    expect([rowsIn(page, 'Docks'), rowsIn(page, 'Harbor')]).toEqual([[], ['Rope waits in its terminal']])
  })

  test('notes an unreachable session, or one that cannot be read, on its own card only', () => {
    const notesWith = (lights: Partial<SessionSummary>, o?: Reading) =>
      everyCard(
        pageOf([session('Harbor', null), session('Docks', 'Harbor'), session('Lights', 'Docks', lights)], [], o).cards,
      ).map(c => [c.name, c.unread])

    expect(notesWith({ state: 'unreachable' })).toEqual([
      ['Harbor', null],
      ['Docks', 'unreachable'],
    ])
    expect(notesWith({}, { damaged: 'Lights' })).toEqual([
      ['Harbor', null],
      ['Docks', "can't be read"],
    ])
  })

  test('tells two coordinators of one name on two machines apart, and names a parent that ended', () => {
    const labelled = { hasCoordinatorLabel: true as const }
    const page = pageOf([
      session('Old quay', null, { state: 'ended' }),
      session('here', 'Old quay', { ...labelled, name: 'Harbor', host: 'local' }),
      session('there', null, { ...labelled, name: 'Harbor' }),
    ])

    expect(page.cards.map(c => [c.sessionKey, c.name, c.origin])).toEqual([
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
