import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { SessionSummary, SummaryAsk, SummaryPr } from '../core/domain/session-tree'
import { projectsPage, type ProjectRow } from '../core/view/projects-page'
import { buildScopedView, type ScopedView } from '../core/view/scoped-view'
import {
  newRowsLabel,
  saysTheSame,
  stillView,
  waitingFor,
  withLiveMarks,
  withShownPrOwners,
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
const PR: SummaryPr = {
  ref: 'acme/harbor#7',
  number: 7,
  title: 'Add tides',
  status: 'checks failed',
  tone: 'error',
  isBranchOwner: true,
  updatedAt: 1,
  actions: [],
  headSha: null,
  needsYou: true,
}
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

  test('holds a PR whose status changed, and says when it no longer waits', () => {
    const withPr = (status: string) =>
      viewOf([session('Harbor', null, { asks: [ask('i1', 10)], prs: [{ ...PR, status }] })])
    const shown = withPr('checks failed')
    const id =
      projectsIn(shown)
        .flatMap(p => p.goals.flatMap(g => g.rows))
        .find(r => r.is === 'pr')?.id ?? ''

    expect(still(shown, withPr('needs review')).prs.map(r => r.pr.status)).toEqual(['checks failed'])
    expect(waiting(shown, withPr('needs review')).newRows?.firstId).toBe(id)
    expect([...waiting(shown, at([ask('i1', 10)])).closed]).toEqual([id])
  })

  test('lets go of a stop the person resumed, also when its Resume went before the stop did', () => {
    const stop = (actions: string[]) => at([{ ...ask('session', 10), kind: 'stop', actions }])
    const shown = stop(['Resume'])
    const sent = drawn(shown, stop([]), press(rowId('Harbor', 'session'), 'closes'))

    expect(idsIn(sent.view)).toEqual(['session'])
    expect(idsIn(drawn(sent.view, at([]), sent.pressed).view)).toEqual([])
  })

  test('keeps a PR of two sessions in its row when a fetch gives it to the other', () => {
    const listedBy = (owner: 'Harbor' | 'Tides', title = PR.title) => {
      const prsOf = (name: string) => [{ ...PR, title, updatedAt: name === owner ? 2 : 1 }]
      return viewOf(['Harbor', 'Tides'].map(name => session(name, null, { asks: [], prs: prsOf(name) })))
    }
    const shown = listedBy('Harbor')
    const moved = withShownPrOwners(shown, listedBy('Tides'))
    const renamed = withShownPrOwners(shown, listedBy('Tides', 'Add tides and moons'))
    const gone = withShownPrOwners(shown, viewOf([session('Tides', null, { asks: [], prs: [PR] })]))

    expect(waiting(shown, moved)).toEqual({ newRows: null, closed: new Set() })
    expect(waiting(shown, renamed)).toMatchObject({ newRows: { names: ['Harbor'] }, closed: new Set() })
    expect(gone.prs.map(r => r.owningSessionName)).toEqual(['Tides'])
  })

  test('says which projects work now', () => {
    const asks = [ask('i1', 10)]
    const shown = projectsIn(at(asks))
    const marked = withLiveMarks(shown, projectsIn(at(asks, [], true)))

    expect(shown.find(p => p.name === 'Harbor')?.now.isWorking).toBe(false)
    expect(marked.find(p => p.name === 'Harbor')?.now.isWorking).toBe(true)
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
