import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary, SummaryAsk } from '../core/domain/session-tree'
import { projectsPage } from '../core/view/projects-page'
import { blockedAgentsOf, everyUnder, sessionSentence, type ShownOrder } from '../core/view/scoped-cards'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import { ask, helper, keyOf, session, terminal } from './scoped-sessions'

const viewOf = (summaries: SessionSummary[], unread: string[] = []) =>
  buildScopedView({ summaries, scope: { kind: 'all' }, unreadSessionKeys: unread.map(keyOf) })
const sessionsIn = (summaries: SessionSummary[]) => viewOf(summaries).status.nodes.flatMap(everyUnder)
const agentsIn = (summaries: SessionSummary[], ...terminals: LiveTerminal[]) =>
  blockedAgentsOf(new Map(sessionsIn(summaries).map(n => [n.sessionKey, n])), terminals)

const orderedRows = (
  summaries: SessionSummary[],
  shown: ShownOrder,
  o: { isOpening?: boolean; unread?: string[] } = {},
) => {
  const { projects, order } = projectsPage(viewOf(summaries, o.unread), shown, o)
  const rows = projects
    .flatMap(p => p.goals)
    .flatMap(g => [...g.rows, ...g.more])
    .flatMap(r => (r.is === 'ask' ? [r.row.sessionName === 'Sails' ? 'sails' : r.row.ask.id] : []))
  return { rows: rows.join(' '), order }
}
const harborWith = (...asks: SummaryAsk[]) => [
  session('Harbor', null, { hasCoordinatorLabel: true, asks }),
  session('Sails', 'Harbor', { asks: [ask('i2', 5)] }),
]
const rowsOfDraws = (...draws: string[][]) => {
  let shown: ShownOrder = []
  return draws.map(ids => {
    const { rows, order } = orderedRows(harborWith(...ids.map(id => ask(id, 50 - Number(id.slice(1))))), shown)
    shown = order
    return rows
  })
}

describe('scoped-cards', () => {
  test('keeps no order until every session was read', () => {
    const summaries = harborWith(ask('i1', 10))

    expect(orderedRows(summaries, [], { unread: ['Sails'] }).order).toEqual([])
    expect(orderedRows(summaries, []).order).not.toEqual([])
  })

  test('adds a new ask after the rows on show, and sorts it in as the person comes back', () => {
    const shown = orderedRows(harborWith(ask('i1', 10)), [])
    const added = harborWith(ask('i9', 90), ask('i1', 10))

    expect(orderedRows(added, shown.order).rows).toBe('i1 sails i9')
    expect(orderedRows(added, shown.order, { isOpening: true }).rows).toBe('i9 i1 sails')
  })

  test('gives a question that comes back its place, and the next one its session asks the place that was left last, once', () => {
    const four = ['i1', 'i2', 'i3', 'i4']

    expect(rowsOfDraws(four, ['i1', 'i3', 'i4'], ['i1', 'i3', 'i4'], four)).toEqual([
      'i1 i2 i3 i4 sails',
      'i1 i3 i4 sails',
      'i1 i3 i4 sails',
      'i1 i2 i3 i4 sails',
    ])
    expect(rowsOfDraws(four, ['i1', 'i3', 'i4'], ['i1', 'i3', 'i4', 'i5'], [...four, 'i5']).slice(2)).toEqual([
      'i1 i5 i3 i4 sails',
      'i1 i2 i5 i3 i4 sails',
    ])
    expect(rowsOfDraws(four, ['i1', 'i3', 'i4', 'i5'], ['i1', 'i3', 'i4', 'i5', 'i6']).slice(1)).toEqual([
      'i1 i5 i3 i4 sails',
      'i1 i5 i3 i4 sails i6',
    ])
    expect(rowsOfDraws(four, ['i1', 'i2', 'i3'], ['i2', 'i3'], ['i2', 'i3', 'i5']).at(-1)).toBe('i5 i2 i3 sails')
    expect(rowsOfDraws(four, [...four, 'i5']).at(-1)).toBe('i1 i2 i3 i4 sails i5')
  })

  test('names an agent whose terminal is blocked, unless its session lists its stop or its dialog', () => {
    const agents = agentsIn(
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
      ...[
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
    ).map(a => [a.title, a.startedBy?.name, a.opens])

    expect(agents).toEqual([
      ['Paint shed waits in its terminal', 'Docks · host-a', keyOf('Paint shed')],
      ['Oars waits in its terminal', 'Harbor · host-a', keyOf('Oars')],
      ['Lighthouse waits in its terminal', undefined, keyOf('Lighthouse')],
      ['Thread waits in its terminal', 'Sails · host-a', keyOf('Sails')],
      ['Cloth is blocked', 'Sails · host-a', keyOf('Sails')],
    ])
  })

  test("asks each terminal of a helper's name, and the starter only when its machine lists none", () => {
    const opensWith = (...terminals: LiveTerminal[]) =>
      agentsIn(
        [
          session('Docks', null, { delegates: [helper('Rope', 'blocked')] }),
          session('Rope shed', 'Docks'),
          session('Rope loft', 'Docks'),
        ],
        ...terminals,
      ).map(a => a.opens)

    expect(opensWith(terminal('Rope', 'Rope shed', false), terminal('Rope', 'Rope loft', true))).toEqual([
      keyOf('Rope loft'),
    ])
    expect(opensWith(terminal('Rope', 'Rope shed', false))).toEqual([])
    expect(opensWith({ ...terminal('Rope', null, true), host: 'host-b' })).toEqual([keyOf('Docks')])
  })

  test('names a helper once, by the session that runs it, when another session has a helper of its name', () => {
    const agents = agentsIn(
      [
        session('Docks', null, { delegates: [helper('Rope', 'blocked')] }),
        session('Harbor', null, { delegates: [helper('Rope', 'blocked')] }),
        session('Rope shed', 'Harbor'),
      ],
      terminal('Rope', 'Rope shed', true),
    )

    expect(agents.map(a => [a.title, a.startedBy?.name])).toEqual([
      ['Rope shed waits in its terminal', 'Harbor · host-a'],
    ])
  })

  test('a session mid-turn works on past a question, and not past a permission prompt or a dialog', () => {
    const isWorkingWith = (kind: SummaryAsk['kind']) =>
      sessionsIn([session('Harbor', null, { isTurnRunning: true, asks: [ask('own', 10, kind)] })])[0]?.isWorking

    expect(isWorkingWith('question')).toBe(true)
    expect(isWorkingWith('permission')).toBe(false)
    expect(isWorkingWith('dialog')).toBe(false)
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
