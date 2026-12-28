import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { buildSessionTree, type SessionSummary } from '../core/domain/session-tree'
import {
  coordinatorPage,
  hasCoordinatorPage,
  type CoordinatorPage,
  type RunSession,
} from '../core/view/coordinator-page'
import type { ShownOrder } from '../core/view/scoped-cards'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import { ask, damaged, helper, keyOf, session, terminal } from './scoped-sessions'

type Reading = {
  unread?: string[]
  damaged?: string
  terminals?: LiveTerminal[]
  order?: ShownOrder
  isOpening?: boolean
}

const pageOf = (summaries: SessionSummary[], o: Reading = {}) =>
  coordinatorPage(
    buildScopedView({
      summaries,
      scope: { kind: 'fleet', rootKey: keyOf('Harbor') },
      unreadSessionKeys: (o.unread ?? []).map(keyOf),
      degradedSources: o.damaged === undefined ? [] : [damaged(o.damaged)],
      terminals: o.terminals,
    }),
    keyOf('Harbor'),
    o.order ?? [],
    o.isOpening,
  )

const asksIn = (page: CoordinatorPage) => page.questions.map(row => [row.sessionName, row.ask.id])
const treeOf = (sessions: RunSession[]): unknown[] => sessions.map(s => [s.name, ...treeOf(s.under)])

describe('coordinator-page', () => {
  test('adds what every session under the coordinator holds, at any depth, and none of its own', () => {
    const page = pageOf([
      session('Harbor', null, { asks: [ask('own', 10)] }),
      session('Sails', 'Harbor', { asks: [ask('stitch', 20)] }),
      session('Sail cloth', 'Sails', {
        asks: [ask('cloth', 30), ask('thread', 40, 'task'), ask('halted', 50, 'stop')],
      }),
      session('Trail notes', null, { asks: [ask('trail', 60)] }),
    ])

    expect(asksIn(page).sort()).toEqual([
      ['Sail cloth', 'cloth'],
      ['Sails', 'stitch'],
    ])
    expect(page.tasks.map(row => row.ask.id)).toEqual(['thread'])
    expect(page.stops.map(row => row.ask.id)).toEqual(['halted'])
    expect(page.counts.needsYou).toBe(3)
  })

  test('lists the sessions it runs by name, each with those it runs under it, and those an ended one left behind', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: [ask('cloth', 30)] }),
      session('Anchors', 'Harbor'),
      session('Buoys', 'Harbor', { state: 'ended', asks: [ask('float', 40)] }),
      session('Buoy lights', 'Buoys'),
    ])

    expect(treeOf(page.sessions)).toEqual([['Anchors'], ['Buoy lights'], ['Buoys'], ['Sails', ['Sail cloth']]])
    expect(page.sessions.filter(s => s.isEnded).map(s => s.name)).toEqual(['Buoys'])
  })

  test('counts a session as running while its agent works and nothing in it waits on the person', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Anchors', 'Harbor', { isTurnRunning: true }),
      session('Docks', 'Harbor', { isTurnRunning: true, asks: [ask('paint', 10)] }),
      session('Sails', 'Harbor', { isTurnRunning: true }),
      session('Sail cloth', 'Sails', { asks: [ask('cloth', 30)] }),
    ])

    expect(page.sessions.map(s => [s.name, s.isRunning])).toEqual([
      ['Anchors', true],
      ['Docks', false],
      ['Sails', true],
    ])
  })

  test('gives a blocked helper of the coordinator a row that opens no page, and one of a child that child’s page', () => {
    const page = pageOf(
      [
        session('Harbor', null, { delegates: [helper('Rope', 'working')] }),
        session('Docks', 'Harbor', { delegates: [helper('Paint', 'working')] }),
      ],
      { terminals: [terminal('Rope', null, true), terminal('Paint', null, true)] },
    )

    expect(page.blockedAgents.map(a => [a.title, a.startedBy?.sessionKey, a.opens]).sort()).toEqual([
      ['Paint waits in its terminal', keyOf('Docks'), keyOf('Docks')],
      ['Rope waits in its terminal', undefined, null],
    ])
    expect(page.counts.needsYou).toBe(0)
  })

  test('holds the order it showed, so a new ask moves nothing above it until the person opens the page again', () => {
    const harbor = session('Harbor', null)
    const before = pageOf([
      harbor,
      session('Docks', 'Harbor', { asks: [ask('paint', 30)] }),
      session('Anchors', 'Harbor'),
      session('Sails', 'Harbor'),
    ])
    const summaries = [
      harbor,
      session('Docks', 'Harbor', { asks: [ask('paint', 30)] }),
      session('Anchors', 'Harbor'),
      session('Sails', 'Harbor', { asks: [ask('cloth', 50)] }),
    ]
    const after = pageOf(summaries, { order: before.order })

    expect(asksIn(after).map(([, id]) => id)).toEqual(['paint', 'cloth'])
    expect(asksIn(pageOf(summaries, { order: before.order, isOpening: true })).map(([, id]) => id)).toEqual([
      'cloth',
      'paint',
    ])
  })

  test('gives a new task the place of a task that left, never of a question', () => {
    const page = (asks: SessionSummary['asks'], order?: ShownOrder) =>
      pageOf([session('Harbor', null), session('Docks', 'Harbor', { asks })], { order })
    const tasksIn = ({ tasks }: CoordinatorPage) => tasks.map(r => r.ask.id)
    const [first, second, added] = [ask('i4', 30, 'task'), ask('i6', 20, 'task'), ask('i9', 90, 'task')]
    const shown = page([ask('i2', 40), first, second])
    const answered = page([first, second], shown.order)
    const done = page([second], shown.order)

    expect(tasksIn(page([first, second, added], answered.order))).toEqual([...tasksIn(shown), 'i9'])
    expect(tasksIn(page([second, added], done.order))).toEqual(tasksIn(shown).map(id => (id === 'i4' ? 'i9' : id)))
  })

  test('counts the sessions not read yet, and leaves the coordinator’s own out of the count', () => {
    const summaries = [session('Harbor', null), session('Docks', 'Harbor'), session('Sails', 'Harbor')]
    expect(pageOf(summaries, { unread: ['Harbor', 'Docks'], damaged: 'Sails' }).unreadSessions).toBe(1)
  })

  test('a session has a coordinator’s page while it carries the label or a live session runs under it', () => {
    const tree = buildSessionTree([
      session('Harbor', null),
      session('Docks', 'Harbor'),
      session('Atlas', null, { role: 'coordinator', hasCoordinatorLabel: true }),
      session('Print shop', null, { delegates: [helper('Proofs', 'working')] }),
      session('Old quay', null),
      session('Nets', 'Old quay', { state: 'ended' }),
    ])
    const withPage = ['Harbor', 'Docks', 'Atlas', 'Print shop', 'Old quay'].filter(n =>
      hasCoordinatorPage(tree, keyOf(n)),
    )

    expect(withPage).toEqual(['Harbor', 'Atlas'])
  })
})
