import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { sessionSentence, sessionsPage, type SessionsPage } from '../core/view/scoped-cards'
import { buildScopedView } from '../core/view/scoped-view'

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

const pageOf = (summaries: SessionSummary[], kept: Kept = NOTHING_KEPT, unread: string[] = []) =>
  sessionsPage(
    buildScopedView({ summaries, scope: { kind: 'all' }, unreadSessionKeys: unread.map(keyOf) }),
    kept.folds,
    kept.order,
  )

const cardIn = (page: SessionsPage, name: string) => {
  const card = page.cards.find(c => c.name === name)
  if (!card) throw new Error(`No card named ${name}`)
  return card
}
const rowsIn = (page: SessionsPage, name: string) => cardIn(page, name).asks.map(r => r.ask.id)
const openIn = (page: SessionsPage) => page.cards.filter(c => c.isOpen).map(c => c.name)

describe('scoped-cards', () => {
  test('gives every coordinator a card after the one that runs it, and each ask to its nearest coordinator only', () => {
    const page = pageOf([
      session('Harbor', null, { asks: [ask('own', 10)] }),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: [ask('cloth', 20), ask('thread', 30, 'task')] }),
      session('Docks', 'Harbor'),
      session('Dock lights', 'Docks'),
      session('Tide alerts', 'Harbor', { asks: [ask('tide', 40)] }),
      session('Atlas', null, { role: 'coordinator' }),
      session('Trail notes', null, { asks: [ask('trail', 50)] }),
    ])

    expect(page.cards.map(c => [c.name, c.depth, c.branch, c.hasCardsUnder])).toEqual([
      ['Harbor', 0, null, true],
      ['Sails', 1, 'mid', false],
      ['Docks', 1, 'last', false],
      ['Atlas', 0, null, false],
    ])
    expect(page.cards.map(c => c.asks.map(r => r.ask.id))).toEqual([['tide', 'own'], ['cloth', 'thread'], [], []])
    expect(cardIn(page, 'Sails').counts).toEqual({ questions: 1, tasks: 1 })
    expect(page.cards.filter(c => c.isClear).map(c => c.name)).toEqual(['Docks', 'Atlas'])
    expect(page.sessions.map(s => [s.name, s.asks.length])).toEqual([['Trail notes', 1]])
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

    expect(page.cards.map(c => [c.name, c.depth, c.ancestorHasMore])).toEqual([
      ['Harbor', 0, []],
      ['Docks', 1, []],
      ['Lights', 2, [true]],
      ['Sails', 1, []],
    ])
  })

  test('opens the first card with rows once every session was read, and no card after that', () => {
    const early = [session('Harbor', null), session('Tide alerts', 'Harbor', { asks: [ask('tide', 10)] })]
    const market = [session('Market', null), session('Permits', 'Market')]
    const reading = pageOf([...early, ...market], NOTHING_KEPT, ['Permits'])
    expect(openIn(reading)).toEqual([])
    expect(reading.order).toEqual([])
    expect(cardIn(reading, 'Market').unread).toBe('reading')
    expect(cardIn(reading, 'Market').isClear).toBe(false)

    const first = pageOf([...early, ...market], reading)
    expect(openIn(first)).toEqual(['Harbor'])

    const asked = [session('Market', null), session('Permits', 'Market', { asks: [ask('permit', 99)] })]
    const later = pageOf([...early, ...asked], first)
    expect(openIn(later)).toEqual(['Harbor'])
    expect(later.cards.map(c => c.name)).toEqual(['Harbor', 'Market'])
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

  test('fills a card for a stopped turn or a dialog, which it neither lists nor counts', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Tides', 'Harbor', { asks: [ask('stopped', 10, 'stop'), ask('allow', 20, 'permission')] }),
    ])

    expect(cardIn(page, 'Harbor').isClear).toBe(false)
    expect(cardIn(page, 'Harbor').counts).toEqual({ questions: 0, tasks: 0 })
    expect(rowsIn(page, 'Harbor')).toEqual([])
  })

  test('notes an unreachable session on its own card only', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Docks', 'Harbor'),
      session('Lights', 'Docks', { state: 'unreachable' }),
    ])

    expect(page.cards.map(c => [c.name, c.unread, c.isClear])).toEqual([
      ['Harbor', null, true],
      ['Docks', 'unreachable', false],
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
