import { expect, test } from 'bun:test'

import type { SessionSummary } from '../../core/domain/session-tree'
import { coordinatorPage } from '../../core/view/coordinator-page'
import { sessionGaps } from '../../core/view/scoped-nothing'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { ask, keyOf, session, terminal } from '../../tests/scoped-sessions'
import { after } from '../../tests/status-helpers'
import { tabBlocks, tabCells } from '../src/draw'
import { drawCoordinatorRows, messagePageBlocks, type CoordinatorRows } from '../src/draw-coordinator'
import { RowClock } from '../src/row-clock'
import { NOW, demoScreen, uiOn } from './fixtures'

const SESSIONS = [
  session('Harbor', null),
  session('Anchors', 'Harbor', { isTurnRunning: true }),
  session('Sails', 'Harbor'),
  session('Sail thread', 'Sails', { asks: [ask('Linen or silk?', 30)] }),
]

function underOf(summaries: SessionSummary[], unreadSessions = 0): CoordinatorRows {
  const root = keyOf('Harbor')
  const terminals = summaries.map(s => terminal(`t-${s.sessionId}`, s.sessionId, false))
  const view = buildScopedView({ summaries, scope: { kind: 'fleet', rootKey: root }, terminals })

  return {
    notices: [],
    selectedKey: null,
    times: [],
    rowIdsByTab: [[], []],
    ids: new Set(),
    top: [],
    groups: {},
    prs: [],
    page: { ...coordinatorPage(view, root, []), unreadSessions },
    isMissingSome: false,
    gaps: sessionGaps(view, root),
    unsentLines: [],
    host: 'host-a',
    terminals,
  }
}

function statusOn(status: string | null, unread = 0) {
  const empty = emptySession()
  const overview = status === null ? null : after(null, status, NOW)
  const screen = demoScreen({ ...empty, ledger: { ...empty.ledger, overview } })

  return tabBlocks({ ...screen, under: underOf(SESSIONS, unread) }, uiOn('overview'))
}

const namesIn = (blocks: ReturnType<typeof tabBlocks>) =>
  blocks.flatMap(b => (b.kind === 'status' ? [b.name] : b.kind === 'fold' ? [b.text] : []))

test('a coordinator’s Status lists what its sessions need and what runs, and no line per session', () => {
  const blocks = statusOn(
    'GOAL: The boat sails | queued Sails up; queued Launch\nNEW: working | Sewing | the first seams\nSERVES: s1 | Sails up',
  )
  const need = blocks.find(b => b.kind === 'status' && b.name === 'Linen or silk?')

  expect(namesIn(blocks)).toEqual(['Sails up', 'Launch', 'Linen or silk?', 'Also under way: 2'])
  expect(need?.kind === 'status' && need.buttons.map(b => b.label)).toEqual(['View question'])
  expect(need?.kind === 'status' && need.under.map(line => line.text)).toEqual(['Sail thread'])
})

test('a coordinator with no Status of its own, or one that can’t be read, still says what its sessions need', () => {
  const unreadable = messagePageBlocks(
    { title: 'Harbor', lines: ['No inbox to read.'] } as never,
    underOf(SESSIONS),
    'overview',
  )

  expect(namesIn(statusOn(null))).toEqual(['Linen or silk?', 'Anchors', 'Sails'])
  expect(namesIn(unreadable)).toEqual(['Linen or silk?', 'Anchors', 'Sails'])
})

test('a coordinator’s Asks says it is reading sessions while a section it leaves out may still get their rows', () => {
  const screen = demoScreen()
  const needsYou = { ...screen.view.needsYou, tasks: [] }
  const idsWith = (view: typeof screen.view, unread: number) =>
    tabBlocks({ ...screen, view, under: underOf(SESSIONS, unread) }, uiOn('needsYou')).map(b => b.id)

  expect(idsWith({ ...screen.view, needsYou }, 2).at(-1)).toBe('reading sessions')
  expect(idsWith({ ...screen.view, needsYou }, 0)).not.toContain('reading sessions')
  expect(idsWith(screen.view, 2)).not.toContain('reading sessions')
})

test('a pull request two sessions list counts once on a coordinator’s tabs, in Asks when it has a row there', () => {
  const pr = {
    ref: 'acme/app#7',
    number: 7,
    title: 'Sew the sails',
    status: '1 comment',
    updatedAt: 40,
    needsYou: true,
  }
  const prs = [{ ...pr, tone: 'warning' as const, actions: [], isBranchOwner: false, headSha: null }]
  const row = { refs: [pr.ref], url: 'https://github.com/acme/app/pull/7', headSha: 'abc123', moves: [] }
  const asks = [{ ...ask(`pr:${pr.ref}`, 30, 'pr'), pr: row }]
  const badgesWith = (owner: Partial<SessionSummary>) => {
    const summaries = [
      session('Harbor', null),
      session('Anchors', 'Harbor', { prs }),
      session('Sails', 'Harbor', owner),
    ]
    const root = keyOf('Harbor')
    const view = buildScopedView({ summaries, scope: { kind: 'fleet', rootKey: root } })
    const screen = {
      view,
      selectedKey: null,
      expandedFolds: new Set<string>(),
      clock: new RowClock(NOW),
      lookup: () => undefined,
    }
    const cells = tabCells(null, drawCoordinatorRows(screen, root, 'needsYou').under ?? null, 'needsYou')

    return cells.flatMap(c => (c.id === 'needsYou' || c.id === 'prs' ? [c.badge] : []))
  }

  expect(badgesWith({ asks })).toEqual(['1', null])
  expect(badgesWith({})).toEqual([null, '1'])
})
