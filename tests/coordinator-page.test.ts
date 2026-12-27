import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { buildSessionTree, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import {
  coordinatorPage,
  hasCoordinatorPage,
  withoutLooseHelpers,
  type CoordinatorPage,
  type RunSession,
} from '../core/view/coordinator-page'
import type { ShownOrder } from '../core/view/scoped-cards'
import { scopedAskMark } from '../core/view/scoped-plan'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import type { StatusPage } from '../core/view/status-page'
import { childRow } from '../core/view/status-page-parts'
import { MORE_OPEN_ID, workFold } from '../core/view/status-work-folds'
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
const sessionsIn = (page: CoordinatorPage) => page.sessions.map(s => s.name)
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

  test('lists the sessions it runs itself, the waiting ones first, and those an ended one left behind', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Anchors', 'Harbor'),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: [ask('cloth', 30)] }),
      session('Buoys', 'Harbor', { state: 'ended', asks: [ask('float', 40)] }),
      session('Buoy lights', 'Buoys'),
    ])

    expect(sessionsIn(page)).toEqual(['Sails', 'Anchors', 'Buoy lights', 'Buoys'])
    expect(page.sessions.map(s => [s.isWaiting, s.isEnded])).toEqual([
      [true, false],
      [false, false],
      [false, false],
      [false, true],
    ])
  })

  test('lists the sessions each session runs under it, the waiting ones first, and holds their order too', () => {
    const at = (cloth: SummaryAsk[], thread: SummaryAsk[]) => [
      session('Harbor', null),
      session('Anchors', 'Harbor'),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: cloth }),
      session('Sail thread', 'Sails', { asks: thread }),
      session('Spools', 'Sail thread'),
    ]
    const before = pageOf(at([], [ask('spin', 30)]))
    const sails = ['Sails', ['Sail thread', ['Spools']], ['Sail cloth']]

    expect(treeOf(before.sessions)).toEqual([sails, ['Anchors']])
    expect(treeOf(pageOf(at([ask('stitch', 40)], []), { order: before.order }).sessions)).toEqual([sails, ['Anchors']])
  })

  test('says that a session was not read on its own line only', () => {
    const summaries = [session('Harbor', null), session('Sails', 'Harbor'), session('Sail cloth', 'Sails')]
    const [sails] = pageOf(summaries, { unread: ['Sail cloth'] }).sessions

    expect([sails?.unread, sails?.under[0]?.unread]).toEqual([null, 'reading'])
  })

  test('marks a session with what waits in it or under it at any depth: ? for a question, □ while only tasks wait', () => {
    const page = pageOf([
      session('Harbor', null),
      session('Docks', 'Harbor'),
      session('Cranes', 'Docks'),
      session('Crane oil', 'Cranes', { asks: [ask('oil', 10), ask('rag', 20, 'task')] }),
      session('Sails', 'Harbor'),
      session('Sail cloth', 'Sails', { asks: [ask('fold', 30, 'task')] }),
    ])

    expect(page.sessions.map(s => [s.name, s.mark.text, s.mark.tone])).toEqual([
      ['Docks', '?', 'needsYou'],
      ['Sails', '□', 'tasks'],
    ])
  })

  test('gives a session with an open dialog or a stopped turn in it or under it the mark its row has on Asks', () => {
    const page = pageOf([
      session('Harbor', null, { asks: [ask('own dialog', 5, 'permission')] }),
      session('Anchors', 'Harbor', { asks: [ask('allow', 10, 'permission'), ask('chain', 20)] }),
      session('Docks', 'Harbor'),
      session('Cranes', 'Docks', { asks: [ask('halted', 30, 'stop'), ask('deny', 40, 'permission')] }),
    ])
    const onAsks = (id: string) => page.stops.filter(row => row.ask.id === id).map(row => scopedAskMark(row))

    expect(page.sessions.map(s => [s.name, [s.mark]])).toEqual([
      ['Anchors', onAsks('allow')],
      ['Docks', onAsks('halted')],
    ])
  })

  test('takes the listed helpers that serve no work out of a Status, with the line that folds them, counts the open work left, and shows the row when one is left', () => {
    const working = (id: string) => ({
      id,
      ref: id,
      kind: 'delegate' as const,
      name: id,
      subjectId: null,
      startedAt: 0,
      endedAt: null,
      lastActivityAt: null,
      delegateState: 'working' as const,
    })
    const row = (id: string, branch: 'last' | null) => childRow(working(id), branch, 0)
    const rows = [
      row('under work', 'last'),
      ...workFold(MORE_OPEN_ID, [row('Docks', null), row('Sails', null), row('Cranes', null)]),
    ]
    const shownWithout = (ids: string[], goal: StatusPage['goal'] = null, finishedFor: string[] = []) => {
      const page = {
        isEmpty: false,
        head: null,
        goal,
        canRestoreGoal: false,
        sync: { is: 'fresh' },
        syncText: null,
        rows,
      }
      const children = finishedFor.map(id => ({ ...working(id), subjectId: 's1', delegateState: 'finished' as const }))
      return withoutLooseHelpers(page as StatusPage, children, new Set(ids)).rows.map(r =>
        r.kind === 'work-fold' ? [r.text, ...r.rows.map(x => x.id)] : r.id,
      )
    }

    const openGoal = { isMet: false, milestones: [] } as unknown as StatusPage['goal']

    expect(shownWithout(['under work', 'Docks'])).toEqual(['under work', ['2 more open', 'Sails', 'Cranes']])
    expect(shownWithout(['Docks', 'Sails'])).toEqual(['under work', 'Cranes'])
    expect(shownWithout(['Docks', 'Sails', 'Cranes'])).toEqual(['under work'])
    expect(shownWithout(['Docks', 'Sails'], openGoal, ['Docks'])).toEqual([
      'under work',
      ['2 more open', 'Docks', 'Cranes'],
    ])
    expect(shownWithout(['Docks', 'Sails'], null, ['Docks'])).toEqual(['under work', 'Cranes'])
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
    expect(page.sessions.map(s => [s.isWaiting, s.mark])).toEqual([[true, page.blockedAgents[0]?.mark]])
  })

  test('holds the order it showed, so a new ask and a newly waiting session move nothing above them until the person opens the page again', () => {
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
      session('Sails', 'Harbor', { asks: [ask('cloth', 10)] }),
    ]
    const after = pageOf(summaries, { order: before.order })

    expect(asksIn(after).map(([, id]) => id)).toEqual(['paint', 'cloth'])
    expect(sessionsIn(after)).toEqual(sessionsIn(before))
    expect(sessionsIn(pageOf(summaries, { order: before.order, isOpening: true }))).toEqual([
      'Docks',
      'Sails',
      'Anchors',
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

  test('says which session is not read yet or can’t be read, and leaves the coordinator’s own out of the count', () => {
    const summaries = [session('Harbor', null), session('Docks', 'Harbor'), session('Sails', 'Harbor')]
    const page = pageOf(summaries, { unread: ['Harbor', 'Docks'], damaged: 'Sails' })

    expect(page.unreadSessions).toBe(1)
    expect(
      page.sessions
        .filter(s => s.unread !== null)
        .map(s => s.name)
        .sort(),
    ).toEqual(['Docks', 'Sails'])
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
