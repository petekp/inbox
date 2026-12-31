import { expect, test } from 'bun:test'

import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { DOT } from '../../core/view/rows'
import { buildScopedView } from '../../core/view/scoped-view'
import { drawAllScreen } from '../src/draw-all'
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

test('an open row on All names its session where its heading does not and, when the page mixes agents, its agent, and a closed row names neither', () => {
  const coord = session('Coordinator', 'Claude', { role: 'coordinator' })
  const worker = session('Worker', 'Codex', { role: 'delegate', explicitParentKey: coord.sessionKey })
  const solo = session('Solo', 'Claude')
  const draw = (summaries: SessionSummary[], opened: SessionSummary) =>
    drawAllScreen({
      view: buildScopedView({ summaries, scope: { kind: 'all' } }),
      selectedKey: `scoped:${opened.sessionKey}/q-${opened.sessionId}`,
      expandedFolds: new Set(),
      clock: new RowClock(10_000),
      lookup: () => undefined,
    }).blocks.flatMap(b => (b.kind === 'row' ? [[b.title, b.source ?? null, b.body.map(l => l.text)]] : []))

  expect(draw([coord, worker, solo], worker)).toEqual([
    ['Ask Coordinator?', null, []],
    ['Ask Worker?', null, [`From Worker${DOT}Codex`, '', '']],
    ['Ask Solo?', null, []],
  ])
  expect(draw([coord, solo], solo)).toEqual([
    ['Ask Coordinator?', null, []],
    ['Ask Solo?', null, ['', '']],
  ])
})
