import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary } from '../core/domain/session-tree'
import type { ShownOrder } from '../core/view/scoped-cards'
import { buildScopedView, type LiveTerminal, type ScopedStatusNode } from '../core/view/scoped-view'
import { sessionsList, type SessionsList } from '../core/view/sessions-list'
import { ask, helper, session, terminal } from './scoped-sessions'

const viewOf = (summaries: SessionSummary[], terminals: LiveTerminal[] = []) =>
  buildScopedView({ summaries, scope: { kind: 'all' }, terminals })
const listOf = (summaries: SessionSummary[], shown: ShownOrder = [], isOpening = false) =>
  sessionsList(viewOf(summaries), shown, isOpening)

const groupsIn = (list: SessionsList) => list.groups.map(g => [g.title, g.rows.map(r => r.ask.id)])
const treeOf = (nodes: readonly ScopedStatusNode[]): unknown[] =>
  nodes.map(n => (n.children.length > 0 ? [n.sessionName, treeOf(n.children)] : n.sessionName))

describe('sessions-list', () => {
  test('lists stopped turns, then what waits now, then the asks of each session at the top, with those of the sessions under it', () => {
    const list = listOf([
      session('Harbor', null, { hasCoordinatorLabel: true, asks: [ask('own', 10)] }),
      session('Sails', 'Harbor', { asks: [ask('cloth', 20), ask('allow', 5, 'permission')] }),
      session('Trail notes', null, { asks: [ask('trail', 50)] }),
      session('Buoys', null, { asks: [{ ...ask('limit', 10, 'stop'), stopKind: 'api-error' }] }),
    ])

    expect(groupsIn(list)).toEqual([
      ['Stopped by an API error', ['limit']],
      ['Needs you now', ['allow']],
      ['Trail notes', ['trail']],
      ['Harbor', ['cloth', 'own']],
    ])
  })

  test('lists a helper blocked in its own terminal under Needs you now, whether or not another row is there', () => {
    const summaries = (...asks: SessionSummary['asks']) => [
      session('Harbor', null, { delegates: [helper('Cloth', 'blocked')], asks }),
    ]
    const headingsWith = (...asks: SessionSummary['asks']) => {
      const { groups, blockedAgents } = sessionsList(viewOf(summaries(...asks), [terminal('Cloth', null, true)]), [])
      return [groups.map(g => g.title), blockedAgents.map(a => a.title)]
    }

    expect(headingsWith()).toEqual([['Needs you now'], ['Cloth waits in its terminal']])
    expect(headingsWith(ask('own', 10))).toEqual([['Needs you now', 'Harbor'], ['Cloth waits in its terminal']])
    expect(headingsWith(ask('allow', 10, 'permission'))).toEqual([['Needs you now'], ['Cloth waits in its terminal']])
  })

  test('keeps the order of its headings, rows and active sessions while on show, and sorts them as the person comes back', () => {
    const workers = (sailsAt: number, docksAt: number) => [
      session('Harbor', null, { hasCoordinatorLabel: true }),
      session('Sails', 'Harbor', { writtenAt: sailsAt, asks: [ask('sails', sailsAt)] }),
      session('Docks', 'Harbor', { writtenAt: docksAt, asks: [ask('docks', docksAt)] }),
    ]
    const trail = (at: number) => session('Trail notes', null, { writtenAt: at, asks: [ask('trail', at)] })
    const shapeOf = (list: SessionsList) => ({ groups: groupsIn(list), active: treeOf(list.active) })
    const shown = listOf([...workers(20, 10), trail(5)])
    const changed = [...workers(20, 60), trail(70)]
    const kept = listOf(changed, shown.order)
    const reopened = listOf(changed, shown.order, true)

    expect(shapeOf(kept)).toEqual(shapeOf(shown))
    expect(groupsIn(reopened)).toEqual([
      ['Trail notes', ['trail']],
      ['Harbor', ['docks', 'sails']],
    ])
    expect(treeOf(reopened.active)).not.toEqual(treeOf(shown.active))
  })

  test('puts what starts to hold a session up above the headings on show', () => {
    const shown = listOf([session('Harbor', null, { asks: [ask('own', 10)] })])
    const blocked = listOf(
      [session('Harbor', null, { asks: [ask('own', 10), ask('allow', 20, 'permission')] })],
      shown.order,
    )

    expect(groupsIn(blocked).map(([title]) => title)).toEqual(['Needs you now', 'Harbor'])
  })

  test('keeps the order of what holds sessions up while on show, as a helper’s own heading gains or loses asks', () => {
    const allow = ask('allow', 20, 'permission')
    const stop = { ...ask('limit', 30, 'stop'), stopKind: 'api-error' as const }
    const listWith = (asks: SessionSummary['asks'], stops: SessionSummary['asks'], shown?: SessionsList) => {
      const harbor = session('Harbor', null, { delegates: [helper('Cloth', 'blocked')], asks })
      const view = viewOf([harbor, session('Buoys', null, { asks: stops })], [terminal('Cloth', null, true)])
      return sessionsList(view, shown?.order ?? [])
    }
    const titles = (list: SessionsList) => list.groups.map(g => g.title)
    const helperOnly = listWith([], [])
    const stopped = listWith([], [stop], helperOnly)
    const asked = listWith([allow], [stop], stopped)
    const answered = listWith([], [stop], asked)

    expect([stopped, asked, answered].map(titles)).toEqual(Array(3).fill(['Needs you now', 'Stopped by an API error']))
    expect(titles(listWith([], [stop]))).toEqual(['Stopped by an API error', 'Needs you now'])
  })

  test('gives a question that comes back its place, and the next one its session asks the place that was left last, once', () => {
    const drawsOf = (...draws: string[][]) => {
      let order: ShownOrder = []
      return draws.map(ids => {
        const asks = ids.map(id => ask(id, 50 - Number(id.slice(1))))
        const list = listOf(
          [session('Harbor', null, { asks }), session('Sails', 'Harbor', { asks: [ask('i2', 5)] })],
          order,
        )
        order = list.order
        return list.groups.flatMap(g => g.rows.map(r => (r.sessionName === 'Harbor' ? r.ask.id : 'sails'))).join(' ')
      })
    }
    const four = ['i1', 'i2', 'i3', 'i4']

    expect(drawsOf(four, ['i1', 'i3', 'i4'], four)).toEqual([
      'i1 i2 i3 i4 sails',
      'i1 i3 i4 sails',
      'i1 i2 i3 i4 sails',
    ])
    expect(drawsOf(four, ['i1', 'i3', 'i4'], ['i1', 'i3', 'i4', 'i5'], [...four, 'i5']).slice(2)).toEqual([
      'i1 i5 i3 i4 sails',
      'i1 i2 i5 i3 i4 sails',
    ])
    expect(drawsOf(four, ['i1', 'i3', 'i4', 'i5'], ['i1', 'i3', 'i4', 'i5', 'i6']).slice(1)).toEqual([
      'i1 i5 i3 i4 sails',
      'i1 i5 i3 i4 sails i6',
    ])
    expect(drawsOf(four, ['i1', 'i2', 'i3'], ['i2', 'i3'], ['i2', 'i3', 'i5']).at(-1)).toBe('i5 i2 i3 sails')
    expect(drawsOf(four, [...four, 'i5']).at(-1)).toBe('i1 i2 i3 i4 sails i5')
  })

  test('keeps the row a press settled in its place, and its session out of Quiet', () => {
    const idle = { state: 'idle' as const }
    const open = viewOf([session('Harbor', null, { ...idle, asks: [ask('first', 20), ask('second', 10)] })])
    const shown = sessionsList(open, [])
    const [first, second] = open.asks
    if (!first || !second) throw new Error('an ask is missing')
    const oneSettled = sessionsList({ ...open, asks: [second], settled: { asks: [first], findings: [] } }, shown.order)
    const quiet = viewOf([session('Harbor', null, idle)])
    const lastSettled = sessionsList({ ...quiet, settled: { asks: [first], findings: [] } }, shown.order)

    expect(groupsIn(oneSettled)).toEqual(groupsIn(shown))
    expect([lastSettled.active.length, lastSettled.quiet.length]).toEqual([1, 0])
    expect(sessionsList(quiet, lastSettled.order).quiet).toHaveLength(1)
  })
})
