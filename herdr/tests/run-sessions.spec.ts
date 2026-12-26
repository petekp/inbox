import { expect, test } from 'bun:test'

import type { SessionSummary } from '../../core/domain/session-tree'
import { coordinatorPage } from '../../core/view/coordinator-page'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { ask, keyOf, session, terminal } from '../../tests/scoped-sessions'
import { withChild } from '../../core/domain/status-children'
import { after } from '../../tests/status-helpers'
import { tabBlocks } from '../src/draw'
import type { CoordinatorRows } from '../src/draw-coordinator'
import { NOW, demoScreen, uiOn } from './fixtures'

const SESSIONS = [
  session('Harbor', null),
  session('Anchors', 'Harbor'),
  session('Sails', 'Harbor'),
  session('Sail cloth', 'Sails'),
  session('Sail thread', 'Sails', { asks: [ask('spin', 30)] }),
  session('Spools', 'Sail thread'),
]

function underOf(summaries: SessionSummary[]): CoordinatorRows {
  const root = keyOf('Harbor')
  const terminals = summaries.map(s => terminal(`t-${s.sessionId}`, s.sessionId, false))
  const view = buildScopedView({ summaries, scope: { kind: 'fleet', rootKey: root }, terminals })
  const { sessions, counts, order } = coordinatorPage(view, root, [])

  return {
    notices: [],
    selectedKey: null,
    times: [],
    rowIdsByTab: [[], []],
    ids: new Set(),
    top: [],
    groups: {},
    prs: [],
    sessions,
    counts,
    unreadSessions: 0,
    isMissingSome: false,
    host: 'host-a',
    terminals,
    order,
  }
}

const COLUMN = { down: '┐', mid: '├', last: '└', past: '│', arm: '╶' }

function linesOn(status: string | null, helpers: Record<string, string>) {
  const started = Object.keys(helpers).reduce(
    (o, name) =>
      withChild(
        o,
        {
          ref: `t-${name}`,
          kind: 'delegate',
          name: `helper ${name}`,
          startedAt: NOW,
          endedAt: null,
          lastActivityAt: NOW,
          delegateState: 'working',
        },
        NOW,
      ),
    status === null ? null : after(null, status, NOW),
  )
  const links = Object.values(helpers).map((id, n) => `LINK: c${n + 1} | ${id}`)
  const overview = links.length === 0 ? started : after(started, links.join('\n'), NOW)
  const empty = emptySession()
  const sample = { ...empty, ledger: { ...empty.ledger, overview } }
  const screen = { ...demoScreen(sample), helpers: overview?.children ?? [], under: underOf(SESSIONS) }

  return tabBlocks(screen, uiOn('overview')).flatMap(b => {
    if (b.kind === 'rule') return [`== ${b.text}`]
    if (b.kind !== 'status') return []
    const columns = Array.from({ length: b.depth + 1 }, (_, depth) => {
      const stroke = b.tree?.find(s => s.depth === depth)
      return stroke ? COLUMN[stroke.is] : ' '
    })
    return [`${columns.join('')} ${b.name}`]
  })
}

test('the sessions a coordinator runs draw as a tree, each coordinator with those it runs joined under it', () => {
  expect(linesOn(null, {})).toEqual([
    '== Sessions',
    '┐ Sails',
    '├┐ Sail thread',
    '│└  Spools',
    '└  Sail cloth',
    '  Anchors',
  ])
})

test('a coordinator listed under its work has the sessions it runs there, and no line under Sessions', () => {
  const lines = linesOn('NEW: working | Masts | two raised', { Sails: 's1', Anchors: 's1' })

  expect(lines).toEqual(['┐ Masts', '├┐ Sails', '│├┐ Sail thread', '││└  Spools', '│└  Sail cloth', '└  Anchors'])
})

test('the sessions of a coordinator whose work has its name follow that row, beside a milestone’s path too', () => {
  const nested = ['├┐ Sail thread', '│└  Spools', '└  Sail cloth', '== Sessions', '  Anchors']
  expect(linesOn('NEW: working | Sails | cut', { Sails: 's1' })).toEqual(['┐ Sails', ...nested])

  const path = 'GOAL: The boat sails | working Sails; queued Launch\nNEW: working | Sails | cut\nSERVES: Sails | Sails'
  expect(linesOn(path, { Sails: 's1' })).toEqual([
    '  Sails',
    '╶┐ Sail thread',
    ' └  Spools',
    '╶  Sail cloth',
    '  Launch',
    '== Sessions',
    '  Anchors',
  ])
})

test('a coordinator’s Asks says it is reading sessions while a section it leaves out may still get their rows', () => {
  const screen = demoScreen()
  const needsYou = { ...screen.view.needsYou, tasks: [] }
  const idsWith = (view: typeof screen.view, unreadSessions: number) =>
    tabBlocks({ ...screen, view, under: { ...underOf(SESSIONS), unreadSessions } }, uiOn('needsYou')).map(b => b.id)

  expect(idsWith({ ...screen.view, needsYou }, 2).at(-1)).toBe('reading sessions')
  expect(idsWith({ ...screen.view, needsYou }, 0)).not.toContain('reading sessions')
  expect(idsWith(screen.view, 2)).not.toContain('reading sessions')
})
