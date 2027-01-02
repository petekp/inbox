import './gpui-stand-in'
import { expect, test } from 'bun:test'
import { buildScopedView } from '../../core/view/scoped-view'
import { projectsPage } from '../../core/view/projects-page'
import { ask, keyOf, session } from '../../tests/scoped-sessions'
import type { RowBlock } from '../src/blocks'
import type { PageRows } from '../src/draw-scoped-rows'
import { projectsItems } from '../src/draw-projects'
import { drawProjectList, NO_PROJECTS } from '../src/draw-project-list'
import { RowClock } from '../src/row-clock'

const WHY = 'Stopped: usage limit reached'
const stopped = { repo: 'acme/harbor', asks: [{ ...ask('session', 10, 'stop'), title: WHY }] }

const pageRows = (selectedKey: string | null): PageRows => ({
  ui: {
    selectedKey,
    collapsedRows: new Set(),
    optionsShown: new Set(),
    typing: null,
    pressErrors: new Map(),
    localResults: new Map(),
  },
  actions: new Map(),
  replyTargets: new Map(),
  lookup: () => undefined,
  clock: new RowClock(1_000),
})

const rowsIn = (blocks: readonly { kind: string }[]) => blocks.filter((b): b is RowBlock => b.kind === 'row')
const wordsOn = (sessions: ReturnType<typeof session>[], selectedKey: string | null = null) => {
  const view = buildScopedView({ summaries: sessions, scope: { kind: 'all' }, mode: 'desktop' })
  const items = projectsItems(projectsPage(view, []).projects, new Set())

  return rowsIn(items.map(i => i.block(pageRows(selectedKey)))).map(r => [r.title, r.source ?? null])
}

test('All says which of a project’s sessions stopped, unless the page names the session above its row', () => {
  const sails = session('Sails', null, { ...stopped, goal: 'Ship sails' })
  const linen = session('Linen', null, { ...stopped, goal: 'Ship linen' })
  const unnamed = session('Linen', null, stopped)
  const isOpen = `scoped:${keyOf('Sails')}/session`

  expect(wordsOn([sails, linen]).sort()).toEqual([
    ['Linen', WHY],
    ['Sails', WHY],
  ])
  expect(wordsOn([sails, linen], isOpen)).toContainEqual(['Sails', WHY])
  expect(wordsOn([sails, unnamed]).sort()).toEqual([
    ['Sails', WHY],
    [WHY, null],
  ])
  expect(wordsOn([sails])).toEqual([[WHY, null]])
  expect(
    wordsOn([
      session('Lead', null, { asks: stopped.asks, goal: 'Ship' }),
      session('Crew', 'Lead', { asks: stopped.asks }),
    ]),
  ).toEqual(
    expect.arrayContaining([
      [WHY, null],
      ['Crew', WHY],
    ]),
  )
})

test('an empty tab says why a session stopped beside its project, and which session it is once the row is open', () => {
  const rowIn = (selectedKey: string | null) => {
    const view = buildScopedView({
      summaries: [session('Here', null, { project: '/here' }), session('Linen', null, stopped)],
      scope: { kind: 'all' },
      mode: 'desktop',
    })
    const o: Parameters<typeof drawProjectList>[0] = {
      view,
      pageKey: keyOf('Here'),
      tab: 'needsYou',
      last: NO_PROJECTS,
      isOpening: true,
      isReading: false,
      inUse: new Set(),
      keptOnly: null,
      isUnderMessage: false,
      putAway: { canSave: true, rows: [], settling: [] },
      listUse: { quietAt: null, holdsLeft: false },
      icons: { hasSidebar: false, pictures: {}, colors: {} },
    }
    const [row] = rowsIn(drawProjectList(o, pageRows(selectedKey)).blocks)
    if (!row) throw new Error('The list has no row')
    return row
  }
  const open = rowIn(`scoped:${keyOf('Linen')}/session`)

  expect(rowIn(null).title).toBe(WHY)
  expect(open.title).toBe(WHY)
  expect(JSON.stringify(open.body)).toContain('Linen')
  expect(JSON.stringify(open.body)).not.toContain(WHY)
})
