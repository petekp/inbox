import { expect, test } from 'bun:test'

import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { buildScopedView } from '../../core/view/scoped-view'
import { drawScopedScreen } from '../src/draw-scoped'
import { RowClock } from '../src/row-clock'

function session(id: string, agent: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  const ask = {
    ...{ id: `q-${id}`, kind: 'question' as const, title: `Ask ${id}?`, context: null, options: ['Yes', 'No'] },
    ...{ rec: 'Yes', recReason: null, isDesignChoice: false, desktopOnly: false, at: 100, holdsUp: [], actions: [] },
  }
  return {
    ...{ format: 1, sessionKey: sessionKeyOf('herdr', 'local', id), sessionId: id, provider: 'herdr' },
    ...{ client: 'herdr', host: 'local', name: id, project: '/repo/app', agent, role: 'standalone' },
    ...{ explicitParentKey: null, nativeParentKey: null, state: 'waiting', writtenAt: 1_000, pid: 1 },
    ...{ goal: null, head: null, isTurnRunning: false, isStopped: false, stopReason: null },
    ...{ counts: { needsYou: 1, findings: 0, prs: 0 }, asks: [ask], findings: [], prs: [] },
    ...{ delegates: [], unreachableSince: null, unreachableWhy: null },
    capabilities: { canFocus: false, remoteActions: [] },
    ...overrides,
  }
}

test('the All page draws each closed ask row’s agent beside its age when the page mixes agents', () => {
  const coord = session('Coordinator', 'Claude', { role: 'coordinator' })
  const worker = session('Worker', 'Codex', { role: 'delegate', explicitParentKey: coord.sessionKey })
  const solo = session('Solo', 'Claude')
  const draw = (summaries: SessionSummary[]) =>
    drawScopedScreen({
      view: buildScopedView({ summaries, scope: { kind: 'all' } }),
      tab: 'needsYou',
      selectedKey: null,
      clock: new RowClock(10_000),
      lookup: () => undefined,
    }).blocks.flatMap(b => (b.kind === 'row' ? [[b.title, b.source ?? null]] : []))

  expect(draw([coord, worker, solo])).toEqual([
    ['Ask Coordinator?', 'Claude'],
    ['Ask Worker?', 'Worker · Codex'],
    ['Ask Solo?', 'Claude'],
  ])
  expect(draw([coord, solo])).toEqual([
    ['Ask Coordinator?', null],
    ['Ask Solo?', null],
  ])
})
