import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary, SummaryAsk } from '../core/domain/session-tree'
import { projectsPage, type ProjectRow } from '../core/view/projects-page'
import { buildScopedView, type ScopedView } from '../core/view/scoped-view'
import {
  newRowsLabel,
  saysTheSame,
  stillView,
  waitingFor,
  withLiveMarks,
  type PressedRows,
} from '../core/view/still-page'
import { ask, keyOf, session } from './scoped-sessions'

const viewOf = (summaries: SessionSummary[]) => buildScopedView({ summaries, scope: { kind: 'all' } })
const at = (harbor: SummaryAsk[], tides: SummaryAsk[] = [], isWorking = false) =>
  viewOf([session('Harbor', null, { asks: harbor, isTurnRunning: isWorking }), session('Tides', null, { asks: tides })])
const projectsIn = (view: ScopedView) => projectsPage(view, []).projects
const drawn = (shown: ScopedView, view: ScopedView, pressed: PressedRows = new Map(), out: string[] = []) =>
  stillView(shown, { view, pressed, isSame: saysTheSame, isOut: id => out.includes(id) })
const still = (shown: ScopedView, view: ScopedView, pressed: PressedRows = new Map()) =>
  drawn(shown, view, pressed).view
const press = (id: string, then: 'closes' | 'stays'): PressedRows => new Map([[id, { then }]])
const idsIn = (view: ScopedView) => view.asks.map(r => r.ask.id)
const rowId = (name: string, id: string) => `scoped:${keyOf(name)}/${id}`
const waiting = (shown: ScopedView, live: ScopedView, pressed?: PressedRows) => {
  const { view, held } = drawn(shown, live, pressed)
  return waitingFor(projectsIn(view), projectsIn(live), held)
}
const prAsk = (label: string, headSha: string): SummaryAsk => ({
  ...ask('pr:acme/harbor#7', 10, 'pr'),
  context: '#7 · 1 comment',
  pr: {
    refs: ['acme/harbor#7'],
    headSha,
    moves: [{ press: { action: 'pr-fix-all', ref: 'acme/harbor#7' }, label, emphasis: 'primary', hotkey: null }],
  },
})
const rowsOf = (view: ScopedView): ProjectRow[] =>
  projectsIn(view).flatMap(p => p.goals.flatMap(g => [...g.rows, ...g.more]))

describe('still-page', () => {
  test('keeps the rows of the page while others come, change and close', () => {
    const shown = at([ask('i1', 10), ask('i2', 5)])
    const live = at([ask('i3', 20), { ...ask('i1', 10), title: 'Asked anew' }], [ask('i4', 30)])
    const page = still(shown, live)

    expect(idsIn(page)).toEqual(idsIn(shown))
    expect(page.asks.map(r => r.ask.title)).toEqual(shown.asks.map(r => r.ask.title))
    expect(rowsOf(page).map(r => r.id)).toEqual(rowsOf(shown).map(r => r.id))
  })

  test('takes what a press checks from a row that reads the same', () => {
    const shown = at([{ ...ask('i1', 10), rowVersion: 'old' }])
    const live = at([{ ...ask('i1', 10), rowVersion: 'new' }])

    expect(still(shown, live).asks.map(r => r.ask.rowVersion)).toEqual(['new'])
  })

  test('lets go of a row the person closed, and keeps one whose press leaves it open', () => {
    const shown = at([ask('i1', 10), ask('i2', 5)])
    const live = at([])

    expect(idsIn(still(shown, live, press(rowId('Harbor', 'i1'), 'closes')))).toEqual(['i2'])
    expect(idsIn(still(shown, live, press(rowId('Harbor', 'i1'), 'stays')))).toEqual(idsIn(shown))
  })

  test('brings back a row the person took back', () => {
    const live = at([ask('i1', 10)])

    expect(idsIn(still(at([]), live))).toEqual([])
    expect(idsIn(still(at([]), live, press(rowId('Harbor', 'i1'), 'closes')))).toEqual(['i1'])
  })

  test('names the projects whose rows wait, where the first one goes, and the rows that closed', () => {
    const shown = at([ask('i1', 10), ask('i2', 5)])
    const live = at([ask('i1', 10), ask('i3', 1)], [ask('i4', 2)])
    const { newRows, closed } = waiting(shown, live)

    expect(newRows?.names.toSorted()).toEqual(['Harbor', 'Tides'])
    expect(newRows?.firstId).toBe(rowId('Harbor', 'i3'))
    expect(newRows?.afterId).toBe(rowId('Harbor', 'i1'))
    expect([...closed]).toEqual([rowId('Harbor', 'i2')])
    expect(waiting(shown, shown)).toEqual({ newRows: null, closed: new Set() })
  })

  test('counts a question whose words changed as new', () => {
    const shown = at([ask('i1', 10)])

    expect(waiting(shown, at([{ ...ask('i1', 10), title: 'Asked anew' }])).newRows?.firstId).toBe(rowId('Harbor', 'i1'))
    expect(waiting(shown, at([ask('i1', 9)])).newRows).toBeNull()
  })

  test('takes the first change a press brings, and holds the row still after it', () => {
    const id = rowId('Harbor', 'i1')
    const titled = (title: string) => at([{ ...ask('i1', 10), title }])
    const first = drawn(titled('Asked'), titled('Asked anew'), press(id, 'stays'))
    const second = drawn(first.view, titled('Asked again'), first.pressed)

    expect([first.view, second.view].map(v => v.asks[0]?.ask.title)).toEqual(['Asked anew', 'Asked anew'])
    expect(waiting(first.view, titled('Asked again'), first.pressed).newRows?.firstId).toBe(id)
  })

  test('counts a row that comes back after its press closed it as new, unless the press failed', () => {
    const id = rowId('Harbor', 'i1')
    const open = at([ask('i1', 10)])
    const whileOut = drawn(open, at([]), press(id, 'closes'), [id])
    const done = drawn(whileOut.view, at([]), whileOut.pressed)

    expect(idsIn(whileOut.view)).toEqual([])
    expect(idsIn(drawn(whileOut.view, open, whileOut.pressed).view)).toEqual(['i1'])
    expect(idsIn(drawn(done.view, open, done.pressed).view)).toEqual([])
  })

  test('holds the row of a PR whose main button changed, and takes the commit of one that reads the same', () => {
    const shown = at([prAsk('Fix', 'a1')])
    const [now] = still(shown, at([prAsk('Address all', 'b2')])).asks
    const [same] = still(shown, at([prAsk('Fix', 'b2')])).asks

    expect(now?.ask.pr?.moves.map(m => m.label)).toEqual(['Fix'])
    expect(waiting(shown, at([prAsk('Address all', 'b2')])).newRows?.firstId).toBe(rowId('Harbor', 'pr:acme/harbor#7'))
    expect(same?.ask.pr?.headSha).toBe('b2')
  })

  test('lets go of a stop the person resumed, also when its Resume went before the stop did', () => {
    const stop = (actions: string[]) => at([{ ...ask('session', 10), kind: 'stop', actions }])
    const shown = stop(['Resume'])
    const sent = drawn(shown, stop([]), press(rowId('Harbor', 'session'), 'closes'))

    expect(idsIn(sent.view)).toEqual(['session'])
    expect(idsIn(drawn(sent.view, at([]), sent.pressed).view)).toEqual([])
  })

  test('says which projects work now', () => {
    const asks = [ask('i1', 10)]
    const shown = projectsIn(at(asks))
    const marked = withLiveMarks(shown, projectsIn(at(asks, [], true)))

    expect(shown.find(p => p.name === 'Harbor')?.now.isWorking).toBe(false)
    expect(marked.find(p => p.name === 'Harbor')?.now.isWorking).toBe(true)
  })

  test('drops a session that can be read again, and no words that need more room come', () => {
    const shownWith = (down: string[]) =>
      projectsIn(
        viewOf([
          session('Harbor', null, { goal: 'Owners book', hasCoordinatorLabel: true, asks: [ask('i1', 10)] }),
          ...['Tides', 'Docks'].map(name =>
            session(name, 'Harbor', down.includes(name) ? { state: 'unreachable' } : {}),
          ),
        ]),
      )
    const unreadIn = (down: string[], live: string[]) =>
      withLiveMarks(shownWith(down), shownWith(live)).flatMap(p => p.goals.map(g => [g.unread, g.unreadRoom]))
    const both = 'unreachable: Docks, Tides'

    expect(unreadIn(['Tides', 'Docks'], ['Docks'])).toEqual([['unreachable: Docks', both]])
    expect(unreadIn(['Tides', 'Docks'], [])).toEqual([[null, both]])
    expect(unreadIn(['Docks'], ['Tides', 'Docks'])).toEqual([['unreachable: Docks', undefined]])
  })

  test('a project on one line that said only that it cannot be read gains no words once it can', () => {
    const shownAs = (given: Partial<SessionSummary>) => projectsIn(viewOf([session('Harbor', null, given)]))
    const nowIn = (projects: ReturnType<typeof projectsIn>) => projects.map(p => [p.now.unread, p.now.text])

    expect(nowIn(shownAs({}))).toEqual([[null, 'Working']])
    expect(nowIn(withLiveMarks(shownAs({ state: 'unreachable' }), shownAs({})))).toEqual([[null, null]])
  })

  test('names one project on the button, and counts the rest', () => {
    const labels = [['Harbor'], ['Harbor', 'Tides'], ['Harbor', 'Tides', 'Docks']].map(newRowsLabel)
    expect(labels.map(({ label, end }) => label + end)).toEqual([
      'New from Harbor',
      'New from Harbor and 1 more',
      'New from Harbor and 2 more',
    ])
  })
})
