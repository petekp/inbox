import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { compareSummaryAsks, withStopsWork } from '../core/domain/ask-order'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { withChild } from '../core/domain/status-children'
import { sessionSummaryOf } from '../core/remote/summary'
import { coordinatorPage } from '../core/view/coordinator-page'
import { projectList } from '../core/view/project-list'
import { projectsPage } from '../core/view/projects-page'
import type { ShownOrder } from '../core/view/scoped-cards'
import { groupScopedAsks } from '../core/view/scoped-groups'
import { buildScopedView } from '../core/view/scoped-view'
import { emptySession } from '../core/view/session-files'
import { coordinatorSteps, sessionView } from '../core/view/session-view'
import { teamOf } from '../core/view/steps-team'
import { NO_HOLDS, SETTLED_MS, type Holds } from '../core/view/timing'
import type { Item, Session } from '../types'
import { ask, keyOf, session } from './scoped-sessions'
import { question, withItems } from './ui-controller-helpers'

const NOW = 1_800_000_000_000
const holding = (...items: Item[]): Session => withItems(emptySession(), items)
const ALL = { kind: 'all' } as const
const stopping = (id: string, at: number): SummaryAsk => ({ ...ask(id, at), stopsAgent: true })
const viewOf = (summaries: SessionSummary[]) => buildScopedView({ summaries, scope: ALL })

const olderGoesOn = ask('older, goes on', 10)
const newerStops = stopping('newer, stops', 90)
const twoSessions = (older: SummaryAsk, newer: SummaryAsk) => [
  session('Anchors', null, { repo: 'tidehouse/anchors', asks: [older] }),
  session('Sails', null, { repo: 'tidehouse/sails', asks: [newer] }),
]

const PAGES: Record<string, (summaries: SessionSummary[]) => string[]> = {
  'All sessions': summaries =>
    projectsPage(viewOf(summaries), []).projects.flatMap(p =>
      p.goals.flatMap(g => g.rows.flatMap(r => (r.is === 'ask' ? [r.row.ask.id] : []))),
    ),
  'the list of projects': summaries =>
    projectList(
      viewOf([...summaries, session('page', null, { repo: 'tidehouse/page' })]),
      keyOf('page'),
    ).projects.flatMap(p => (p.row?.is === 'ask' ? [p.row.row.ask.id] : [])),
  'the web and iPhone': summaries =>
    groupScopedAsks(viewOf(summaries).asks, ALL).flatMap(g => g.rows.map(r => r.ask.id)),
  'the iPhone’s urgency order': summaries =>
    summaries
      .flatMap(({ sessionKey, asks }) => asks.map(a => ({ sessionKey, ask: a })))
      .sort((a, b) => compareSummaryAsks(a, b, 'mobile'))
      .map(a => a.ask.id),
}

describe('questions that stop an agent come first', () => {
  for (const [page, idsOn] of Object.entries(PAGES)) {
    test(`on ${page}, between sessions, whichever question is newer`, () => {
      expect(idsOn(twoSessions(olderGoesOn, newerStops))).toEqual([newerStops.id, olderGoesOn.id])
      expect(idsOn(twoSessions({ ...olderGoesOn, stopsAgent: true }, ask(newerStops.id, 90)))).toEqual([
        olderGoesOn.id,
        newerStops.id,
      ])
    })
  }

  test('only while a summary says so, as one from an older Inbox never does', () => {
    const [older, newer] = [ask('older', 10), ask('newer', 90)]
    const orders = Object.entries(PAGES).map(([page, idsOn]) => [page, idsOn(twoSessions(older, newer))])

    expect(orders).toEqual([
      ['All sessions', ['newer', 'older']],
      ['the list of projects', ['newer', 'older']],
      ['the web and iPhone', ['newer', 'older']],
      ['the iPhone’s urgency order', ['older', 'newer']],
    ])
  })

  test('after a stopped turn and an open dialog', () => {
    const summaries = [
      session('Sails', null, { asks: [stopping('stops', 1)] }),
      session('Anchors', null, { asks: [ask('halted', 90, 'stop')] }),
    ]

    expect(PAGES['All sessions']?.(summaries)).toEqual(['halted', 'stops'])
  })

  test('after an open dialog in the row the list of projects shows of a project', () => {
    const inOneRepo = (...asks: SummaryAsk[]) =>
      asks.map(a => session(a.id, null, { repo: 'tidehouse/anchors', asks: [a] }))
    const dialog = ask('dialog', 1, 'permission')

    expect(PAGES['the list of projects']?.(inOneRepo(stopping('stops', 90), dialog))).toEqual(['dialog'])
    expect(PAGES['the list of projects']?.(inOneRepo(stopping('stops', 1), ask('goes on', 90)))).toEqual(['stops'])
  })

  test('on a session’s own page, and the others keep their order', () => {
    const items = [
      { ...question('old'), turn: 1 },
      { ...question('stops'), turn: 1, stopsWork: true },
      { ...question('goes on'), turn: 3, stopsWork: false },
    ]
    const idsOf = (list: Item[]) =>
      sessionView(holding(...list), NOW, SETTLED_MS, NO_HOLDS).needsYou.questions.map(r => r.id)

    expect(idsOf(items)).toEqual(['stops', 'goes on', 'old'])
    expect(idsOf(items.map(({ stopsWork: _said, ...item }) => item))).toEqual(['goes on', 'old', 'stops'])
  })

  test('on a session’s own page from the next visit, when the agent says so of an open question', () => {
    const first = { ...question('first'), ask: 'first', turn: 3 }
    const second = { ...question('second'), ask: 'second', turn: 1 }
    const once = withStopsWork(second, true, NOW)
    const twice = withStopsWork(once, false, NOW + 1)
    const thrice = withStopsWork(twice, true, NOW + 2)
    const orderOn = (changed: Item, shownSince: number, timesAway: Holds['timesAway'] = []) => {
      const s = holding(first, changed)
      const holds = { ...NO_HOLDS, shownSince, timesAway }
      const view = sessionView(s, NOW + 3, SETTLED_MS, holds)

      return [view.needsYou.questions.map(r => r.id), view.steps.needsYou?.asks.map(a => a.name)]
    }
    const stays = [
      ['first', 'second'],
      ['first', 'second'],
    ]

    const moves = [
      ['second', 'first'],
      ['second', 'first'],
    ]

    for (const changed of [once, twice, thrice]) expect(orderOn(changed, NOW - 1)).toEqual(stays)
    expect(orderOn(thrice, NOW + 3)).toEqual(moves)
    expect(orderOn(thrice, NOW - 9, [{ from: NOW - 5, to: NOW + 3 }])).toEqual(moves)
    expect(orderOn(thrice, NOW - 9, [{ from: NOW - 5, to: NOW - 1 }])).toEqual(stays)
    expect(orderOn(twice, NOW + 3)).toEqual(stays)
  })
})

describe('a coordinator’s page', () => {
  const pageOf = (asks: SummaryAsk[], order: ShownOrder = [], isOpening = false, own: SummaryAsk[] = []) =>
    coordinatorPage(
      buildScopedView({
        summaries: [session('Harbor', null, { asks: own }), session('Sails', 'Harbor', { asks })],
        scope: { kind: 'fleet', rootKey: keyOf('Harbor') },
      }),
      keyOf('Harbor'),
      order,
      isOpening,
    )
  const leadsOn = (page: ReturnType<typeof pageOf>) =>
    page.questions.filter(q => page.leads.has(`scoped:${q.sessionKey}/${q.ask.id}`)).map(q => q.ask.id)

  test('puts a question that stopped a session it runs before the coordinator’s own', () => {
    expect(leadsOn(pageOf([olderGoesOn, newerStops]))).toEqual([newerStops.id])
  })

  test('moves no row while the person stays, and sorts again as they come back', () => {
    const shown = pageOf([olderGoesOn])
    const arrived = pageOf([olderGoesOn, newerStops], shown.order)
    const again = pageOf([olderGoesOn, newerStops], arrived.order, true)
    const wentOn = pageOf([olderGoesOn, ask(newerStops.id, 90)], again.order)

    expect(arrived.questions.map(q => q.ask.id)).toEqual([olderGoesOn.id, newerStops.id])
    expect(leadsOn(arrived)).toEqual([])
    expect(leadsOn(again)).toEqual([newerStops.id])
    expect(leadsOn(wentOn)).toEqual([newerStops.id])
  })

  test('lists what needs the person on Status in the order of its Asks', () => {
    const own = holding(
      { ...question('own'), ask: 'Own, goes on' },
      { ...question('own2'), ask: 'Own, stops', stopsWork: true },
    )
    const namesWith = (own2: SummaryAsk) => {
      const page = pageOf([olderGoesOn, newerStops], [], false, [own2])
      const team = teamOf(page, [], 'host-a', [], false)
      const view = sessionView(own, NOW, SETTLED_MS, NO_HOLDS)

      return coordinatorSteps(view, own, NOW, team, NO_HOLDS).needsYou?.asks.map(a => a.name)
    }
    const others = [newerStops.title, 'Own, goes on', olderGoesOn.title]

    expect(namesWith(stopping('own2', 5))).toEqual(['Own, stops', ...others])
    expect(namesWith(ask('own2', 5))).toEqual([newerStops.title, 'Own, stops', 'Own, goes on', olderGoesOn.title])
  })

  test('puts a stopped turn and an open dialog before such a question on Status, also once it is answered', () => {
    const own = holding({ ...question('own'), ask: 'Own, goes on' })
    const held = [ask('halted', 1, 'stop'), ask('dialog', 2, 'permission')]
    const namesOn = (page: ReturnType<typeof pageOf>) => {
      const view = sessionView(own, NOW, SETTLED_MS, NO_HOLDS)
      const team = teamOf(page, [], 'host-a', [], false)

      return coordinatorSteps(view, own, NOW, team, NO_HOLDS).needsYou?.asks.map(a => a.name)
    }
    const opened = pageOf([...held, newerStops])

    expect(namesOn(opened)).toEqual(['halted', 'dialog', newerStops.title, 'Own, goes on'])
    expect(namesOn(pageOf(held, opened.order))).toEqual(['halted', 'dialog', 'Own, goes on'])
    expect(namesOn(pageOf(held))).toEqual(['Own, goes on', 'halted', 'dialog'])
  })
})

describe('a session’s summary', () => {
  const asked = holding({ ...question('q1'), stopsWork: true })
  const saysStopped = (s: Session) =>
    sessionSummaryOf({
      ...{ sessionKey: sessionKeyOf('local', 'local', 's'), sessionId: 's', provider: 'local', client: 'claude-code' },
      ...{ host: 'local', name: 's', project: null, agent: 'Claude', writtenAt: NOW, session: s },
      view: sessionView(s, NOW, SETTLED_MS, NO_HOLDS),
    }).asks[0]?.stopsAgent === true
  const withPresence = (presence: Partial<Session['presence']>): Session => ({
    ...asked,
    presence: { ...asked.presence, isTurnRunning: false, ...presence },
  })
  const withHelper = (kind: 'subagent' | 'delegate'): Session => {
    const s = withPresence({})
    const helper = { ref: 'h', kind, name: 'Sewing', startedAt: NOW, endedAt: null, lastActivityAt: NOW }

    return { ...s, ledger: { ...s.ledger, overview: withChild(s.ledger.overview, helper, NOW) } }
  }

  test('says the agent stopped once its turn ended with a question it can’t go on without', () => {
    expect(saysStopped(withPresence({}))).toBe(true)
    expect(saysStopped(withHelper('delegate'))).toBe(true)
  })

  test('says no such thing while anything of the agent’s runs, or when the agent did not say so', () => {
    const { turnsStarted } = asked.presence

    expect(saysStopped(withPresence({ isTurnRunning: true }))).toBe(false)
    expect(saysStopped(withPresence({ workLeftIn: turnsStarted }))).toBe(false)
    expect(saysStopped(withHelper('subagent'))).toBe(false)
    for (const stopsWork of [false, undefined])
      expect(saysStopped(holding({ ...question('q1'), stopsWork }))).toBe(false)
  })
})
