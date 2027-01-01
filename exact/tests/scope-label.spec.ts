import { expect, test } from 'bun:test'
import { findCoordinatorRoots } from '../bridge/coordinator-roots'
import { entryAttention } from '../bridge/local-sessions'
import { scopeLabel, type RecordOf } from '../bridge/scope-label'
import { buildScopeEntries } from '../bridge/scoped-view'

type State = 'active' | 'working' | 'ended' | 'disconnected' | 'unavailable'

const entry = (id: string, { state = 'active' as State, fresh = true, asks = 0 } = {}) => ({
  ...{ id, session: id, name: id, project: 'inbox', location: 'here', host: 'here', agent: 'Claude', state },
  ...{ reason: '', asks, attention: '', fresh, readOnly: false, duplicate: false },
})
const IDLE = { asks: 0, state: 'active' as const, own: '' }
const recordsOf =
  (records: Record<string, ReturnType<RecordOf>>): RecordOf =>
  id =>
    records[id]

test('a session’s list entry names the message that waits for the person’s next one when it has no counts', () => {
  const none = { asks: 0, findings: 0, prs: 0 }

  expect(entryAttention(none, null)).toBe('')
  expect(entryAttention(none, 'Fix')).toBe('Not sent until you write: Fix')
  expect(entryAttention({ ...none, findings: 2 }, 'Fix')).toBe('Finds 2')
})

test('the entry for several sessions names a message that waits in one of them, and its asks first', () => {
  const members = [entry('harbor'), entry('pier')]
  const recordOf = recordsOf({ harbor: { unsent: 'Fix' } })
  const named = { attention: 'Not sent until you write in harbor: Fix', fresh: true }

  expect(scopeLabel(members, IDLE, recordOf)).toEqual(named)
  expect(scopeLabel(members, { ...IDLE, own: 'Finds 1' }, recordOf)).toEqual(named)
  expect(scopeLabel(members, { ...IDLE, asks: 2, state: 'waiting' }, recordOf)).toEqual({
    attention: 'Asks 2',
    fresh: true,
  })
  expect(scopeLabel([entry('harbor', { state: 'ended', fresh: false })], IDLE, recordOf)).toEqual({
    attention: '',
    fresh: true,
  })
  expect(buildScopeEntries(members, [], recordOf)[0]).toMatchObject(named)
})

function harborFleet(recordOf: RecordOf, hasUnreadSource?: boolean) {
  const claims = (labels: string[]) => ({ role: 'coordinator' as const, labels, herdr: null, domain: null })
  return findCoordinatorRoots(
    [entry('harbor'), entry('pier')],
    new Map([
      ['harbor', claims([])],
      ['pier', claims(['harbor'])],
    ]),
    session => ({
      binding: { source: 'herdr', socket: 's', appHome: '/app', session, terminal: `t-${session}` },
      discoveryOrder: 0,
    }),
    undefined,
    [],
    recordOf,
    hasUnreadSource,
  )
}

test('a Fleet’s list entry names a message that waits in a session it runs', () => {
  const named = { name: 'harbor', attention: 'Not sent until you write in pier: Fix', fresh: true }
  expect(harborFleet(recordsOf({ pier: { unsent: 'Fix' } }))).toMatchObject([named])
})

test('the entries for All sessions and a Fleet may be out of date while a source of sessions was never read', () => {
  expect(harborFleet(recordsOf({}))).toMatchObject([{ attention: '', fresh: true }])
  expect(harborFleet(recordsOf({}), true)).toMatchObject([{ attention: '', fresh: false }])
  expect(buildScopeEntries([entry('quiet')], [], recordsOf({}))[0]).toMatchObject({ attention: '', fresh: true })
  expect(buildScopeEntries([entry('quiet')], [], recordsOf({}), true)[0]).toMatchObject({ attention: '', fresh: false })
})

test('the entry for several sessions may be out of date while an idle one was not read, unless it has no Inbox', () => {
  const quiet = entry('quiet')
  const unread = (state: State) => [quiet, entry('unread', { state, fresh: false })]
  const isFresh = (members: ReturnType<typeof unread>, state: 'active' | 'working' = 'active', recordOf?: RecordOf) =>
    scopeLabel(members, { ...IDLE, state }, recordOf ?? recordsOf({})).fresh

  expect(isFresh([quiet])).toBe(true)
  expect(isFresh(unread('active'))).toBe(false)
  expect(isFresh(unread('disconnected'))).toBe(false)
  expect(isFresh(unread('ended'))).toBe(true)
  expect(isFresh(unread('active'), 'working')).toBe(true)
  expect(isFresh(unread('unavailable'), 'active', recordsOf({ unread: { hasInbox: false } }))).toBe(true)
})
