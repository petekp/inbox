import { expect, test } from 'bun:test'
import type { SummaryAsk } from '../../core/domain/session-tree'
import { ask, session } from '../../tests/scoped-sessions'
import { visitTo } from '../bridge/page-visits'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { SCOPE_ALL_ID } from '../view-limits'

const stopping = (id: string, at: number): SummaryAsk => ({ ...ask(id, at), stopsAgent: true })
const NOW = 1_800_000_000_000
const SECOND = 1_000

function shownTo(viewer: string, sails: SummaryAsk[], anchors: SummaryAsk[], now: number): string[] {
  const { view } = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [session('Sails', null, { asks: sails }), session('Anchors', null, { asks: anchors })],
    visit: visitTo({ id: SCOPE_ALL_ID, viewer }, now),
    now,
  })

  return view.asks.map(row => row.title)
}

test('no row moves as an agent’s turn starts or a question arrives, until the person comes back', () => {
  const older = [ask('older', 10)]
  const opened = shownTo('mac', [stopping('stops', 5), stopping('stops too', 4)], older, NOW)
  const goesOn = shownTo('mac', [ask('stops too', 4)], older, NOW + SECOND)
  const arrived = shownTo('mac', [ask('stops too', 4)], [stopping('newest', 90), ...older], NOW + 2 * SECOND)

  expect(opened).toEqual(['stops', 'stops too', 'older'])
  expect(goesOn).toEqual(['stops too', 'older'])
  expect(arrived).toEqual(['stops too', 'older', 'newest'])

  visitTo({ id: 'another page', viewer: 'mac' }, NOW + 3 * SECOND)
  expect(shownTo('mac', [ask('stops too', 4)], [stopping('newest', 90), ...older], NOW + 4 * SECOND)).toEqual([
    'newest',
    'older',
    'stops too',
  ])
})

test('each device keeps the order it was shown, and one that left gets a new one', () => {
  const [sails, anchors] = [[stopping('stops', 5)], [ask('older', 10)]]
  shownTo('laptop', sails, anchors, NOW)

  expect(shownTo('phone', [ask('stops', 5)], anchors, NOW + SECOND)).toEqual(['older', 'stops'])
  expect(shownTo('laptop', [ask('stops', 5)], anchors, NOW + SECOND)).toEqual(['stops', 'older'])
  expect(shownTo('laptop', [ask('stops', 5)], anchors, NOW + 90 * SECOND)).toEqual(['older', 'stops'])
})
