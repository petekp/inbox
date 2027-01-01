import { afterAll, beforeAll, expect, test } from 'bun:test'
import { advanceMotion } from '../tools/motion-rules'
import { startFixture } from './fixture-server'
import type { Result } from '../app.contract'

let session = ''
let view: Result<'loadInbox'>
let stopFixture = async () => {}

beforeAll(async () => {
  const fixture = await startFixture()
  ;({ session, view } = fixture)
  stopFixture = fixture.stop
})
afterAll(() => stopFixture())

const emptyFrame: Result<'advanceMotion'> = {
  session: '',
  signature: '',
  asks: [],
  finds: [],
  prs: [],
  holds: false,
  heldUntil: 0,
  asksEmptied: false,
  findsEmptied: false,
  deadline: 0,
}

test('advanceMotion emits boolean hasPanel and joins local feedback by row id and version, on a row that is sending too', () => {
  const openAsk = view.asks.find(row => row.waiting)?.id ?? ''
  const openFind = view.findings.find(row => row.waiting)?.id ?? ''
  const selectedPr = view.prLines.find(row => (row.kind === 'thread' || row.kind === 'check') && row.waiting)?.id ?? ''
  const prRow = view.prLines.find(row => row.id === selectedPr)!
  const askRow = view.asks.find(row => row.id === openAsk)!
  const signature = `${session}:${view.rowVersion}:${view.prVersion}:${openAsk}:${openFind}:${selectedPr}:false:false:`
  const frame = advanceMotion([
    signature,
    view,
    openAsk,
    openFind,
    selectedPr,
    askRow.id,
    '',
    emptyFrame,
    1000,
    false,
    [
      {
        sequence: 1,
        session,
        row: askRow.id,
        version: askRow.version,
        text: 'Copied command',
        pending: false,
        failed: false,
      },
      {
        sequence: 2,
        session,
        row: prRow.id,
        version: prRow.version,
        text: 'Could not open PR',
        pending: false,
        failed: true,
      },
      {
        sequence: 3,
        session,
        row: openFind,
        version: 'stale-version',
        text: 'Should not match',
        pending: false,
        failed: true,
      },
    ],
  ])

  expect(frame.session).toBe(session)
  expect(frame.signature).toBe(signature)
  expect(frame.asks.flatMap(g => g.rows).length).toBeGreaterThan(0)
  expect(frame.finds.flatMap(g => g.rows).length).toBeGreaterThan(0)
  expect(frame.prs.length).toBeGreaterThan(0)

  for (const row of [...frame.asks.flatMap(g => g.rows), ...frame.finds.flatMap(g => g.rows), ...frame.prs]) {
    expect(typeof row.hasPanel).toBe('boolean')
    expect(typeof row.phase).toBe('string')
    expect(typeof row.since).toBe('number')
    expect(typeof row.localText).toBe('string')
    expect(typeof row.localFailed).toBe('boolean')
  }

  expect(frame.asks.flatMap(g => g.rows).find(r => r.id === askRow.id)).toMatchObject({
    isSending: true,
    localText: 'Copied command',
    localFailed: false,
  })
  expect(frame.prs.find(r => r.id === prRow.id)).toMatchObject({
    localText: 'Could not open PR',
    localFailed: true,
  })
  expect(frame.finds.flatMap(g => g.rows).find(r => r.id === openFind)).toMatchObject({
    localText: '',
    localFailed: false,
  })

  const next = advanceMotion([signature + ':2', view, '', openFind, '', '', '', frame, 1020, false, []])
  expect(next.session).toBe(session)
  const closedAsk = next.asks.flatMap(g => g.rows).find(row => row.id === openAsk)
  expect(closedAsk?.phase).toBe('closing')
  expect(closedAsk?.hasPanel).toBe(true)
})

test('a section leaves with its last row while the rest holds its place, and a section with no rows never shows', () => {
  const [kept, emptied] = view.askGroups.filter(g => g.rows.length > 0)
  if (!kept || !emptied) throw new Error('the fixture has no two sections with rows')
  const withoutRows = { ...emptied, count: 0, rows: [], result: [] }
  const step = (askGroups: typeof view.askGroups, before: typeof emptyFrame, now: number) =>
    advanceMotion(['', { ...view, askGroups }, '', '', '', '', '', before, now, false, []])
  const idsOf = (frame: typeof emptyFrame) => frame.asks.map(g => g.id)

  expect(idsOf(step([kept, withoutRows], emptyFrame, 1000))).toEqual([kept.id])

  let frame = step([kept, emptied], emptyFrame, 1000)
  expect(idsOf(frame)).toEqual([kept.id, emptied.id])
  expect(frame.holds).toBe(false)
  frame = step([kept, withoutRows], frame, 2000)
  expect(idsOf(frame)).toEqual([kept.id])
  expect(frame.holds).toBe(true)
  while (frame.holds) frame = step([kept, withoutRows], frame, frame.deadline)
  expect(frame.deadline).toBe(0)
  expect(idsOf(frame)).toEqual([kept.id])
  expect(frame.holds).toBe(false)
})

test('a second press holds the rows again only once the row it closes has drawn its panel', () => {
  const [first, second] = view.askGroups.flatMap(g => g.rows).filter(row => row.state !== 'settled')
  if (!first || !second) throw new Error('the fixture has no two open asks')
  const press = (open: string, before: Result<'advanceMotion'>, now: number) =>
    advanceMotion([open + now, view, open, '', '', '', '', before, now, false, []])
  const resting = press(first.id, press(first.id, press('', emptyFrame, 0), 1000), 9000)

  const moving = press(second.id, resting, 10000)
  expect(moving.holds).toBe(true)
  expect(press('', moving, 10150).holds).toBe(false)
  expect(press('', moving, 10400).holds).toBe(true)
})
