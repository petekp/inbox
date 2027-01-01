import { afterEach, expect, setSystemTime, test } from 'bun:test'
import type { SessionSummary, SummaryAsk } from '../../core/domain/session-tree'
import { ask, keyOf, session } from '../../tests/scoped-sessions'
import { localCatalogId } from '../bridge/local-sessions'
import { pressedOn, visitTo } from '../bridge/page-visits'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { heartbeat } from '../bridge/viewers'
import { SCOPE_ALL_ID } from '../view-limits'

const stopping = (id: string, at: number): SummaryAsk => ({ ...ask(id, at), stopsAgent: true })
const NOW = 1_800_000_000_000
const SECOND = 1_000
const MINUTE = 60 * SECOND

afterEach(() => {
  setSystemTime()
})

function shownOn(pageId: string, viewer: string, summaries: SessionSummary[], now: number): string[] {
  const { view } = projectScopedSnapshot({
    scopeId: pageId,
    summaries,
    idOfSessionKey: localCatalogId,
    visit: visitTo({ id: pageId, viewer }, now),
    now,
  })

  return view.asks.map(row => row.title)
}

const shownTo = (viewer: string, sails: SummaryAsk[], anchors: SummaryAsk[], now: number): string[] =>
  shownOn(
    SCOPE_ALL_ID,
    viewer,
    [session('Sails', null, { asks: sails }), session('Anchors', null, { asks: anchors })],
    now,
  )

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

test('a page left on screen gets a new order once nobody has touched it for 10 minutes', () => {
  const [sails, anchors] = [[ask('older', 10)], [ask('newer', 20)]]
  const all = SCOPE_ALL_ID
  const shownAfter = (viewer: string, minutes: number, touch?: (at: number) => void) => {
    shownTo(viewer, sails, anchors, NOW)
    visitTo({ id: all, viewer, folds: 'none' }, NOW)
    for (let at = SECOND; at < minutes * MINUTE; at += 30 * SECOND) {
      if (at === SECOND + 5 * MINUTE) touch?.(NOW + at)
      shownTo(viewer, sails, [stopping('newest', 90), ...anchors], NOW + at)
    }
    return shownTo(viewer, sails, [stopping('newest', 90), ...anchors], NOW + minutes * MINUTE)
  }
  const untouched = shownAfter('untouched', 11)
  const folded = shownAfter('folded', 11, at => visitTo({ id: all, viewer: 'folded', folds: 'one' }, at))
  const pressed = shownAfter('pressed', 11, at => pressedOn(all, at))

  expect(shownAfter('held', 9)).toEqual(['newer', 'newest', 'older'])
  expect(untouched).toEqual(['newest', 'newer', 'older'])
  expect(folded).toEqual(['newer', 'newest', 'older'])
  expect(pressed).toEqual(['newer', 'newest', 'older'])
})

const PAGES = [
  { page: 'a page of several sessions', id: SCOPE_ALL_ID },
  { page: 'the page of one session outside Herdr', id: localCatalogId(keyOf('Sails')) },
]

test.each(PAGES)('no row moves on $page under a person who types or has a reply open', async ({ id }) => {
  const typing = { replies: ['scoped:older'], drafted: ['scoped:older'], listActive: true }
  const quiet = { replies: [], drafted: [], listActive: false }
  const shownAfter = async (viewer: string, minutes: number, use: Record<string, unknown>) => {
    const shown = (asks: SummaryAsk[], at: number) => shownOn(id, viewer, [session('Sails', null, { asks })], at)
    const older = ask('older', 10)
    const answers: Promise<unknown>[] = []
    shown([older], NOW)
    for (let at = 0; at < minutes * MINUTE; at += 15 * SECOND) {
      setSystemTime(NOW + at)
      answers.push(heartbeat({ session: id, id: viewer, ...use }).catch(() => null))
      shown([stopping('newest', 90), older], NOW + at)
    }
    await Promise.all(answers)
    return shown([stopping('newest', 90), older], NOW + minutes * MINUTE)
  }

  expect(await shownAfter('types', 25, typing)).toEqual(['older', 'newest'])
  expect(await shownAfter('scrolls', 25, { ...quiet, listActive: true })).toEqual(['older', 'newest'])
  expect(await shownAfter('left a draft', 25, { ...typing, listActive: false })).toEqual(['older', 'newest'])
  expect(await shownAfter('opened a reply', 25, { ...quiet, replies: ['scoped:older'] })).toEqual(['older', 'newest'])
  expect(await shownAfter('looks away', 25, quiet)).toEqual(['newest', 'older'])
})
