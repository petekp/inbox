import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { SessionSummary, SummaryAsk, SummaryFinding } from '../core/domain/session-tree'
import { elsewhereOf, hasHadRows } from '../core/view/next-session'
import { askedBy, type PutAway } from '../core/view/next-put-away'
import { buildScopedView, type LiveTerminal } from '../core/view/scoped-view'
import { emptySession } from '../core/view/session-files'

const ask = (kind: SummaryAsk['kind'], at: number): SummaryAsk => ({
  id: `${kind}-${at}`,
  kind,
  title: kind,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at,
  holdsUp: [],
  actions: [],
})

const finding = (kind: SummaryFinding['kind'], at: number): SummaryFinding => ({
  id: `${kind}-${at}`,
  kind,
  title: kind,
  detail: null,
  path: null,
  at,
})

const session = (name: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  format: 1,
  sessionKey: name,
  sessionId: name,
  provider: 'herdr',
  client: 'claude-code',
  host: 'local',
  name,
  project: null,
  agent: 'Claude',
  role: 'standalone',
  explicitParentKey: null,
  nativeParentKey: null,
  state: 'idle',
  writtenAt: 1,
  pid: null,
  goal: null,
  head: null,
  isTurnRunning: false,
  isStopped: false,
  stopReason: null,
  counts: { needsYou: 0, findings: 0, prs: 0 },
  asks: [],
  findings: [],
  prs: [],
  delegates: [],
  unreachableSince: null,
  unreachableWhy: null,
  capabilities: { canFocus: false, remoteActions: [] },
  ...overrides,
})

function elsewhere(
  tab: 'needsYou' | 'findings',
  others: SessionSummary[],
  more: { keptId?: string; isInUse?: boolean; unread?: string[]; putAway?: PutAway[]; terminals?: LiveTerminal[] } = {},
) {
  const page = session('page')
  const view = buildScopedView({
    summaries: [page, ...others],
    scope: { kind: 'all' },
    unreadSessionKeys: more.unread ?? [],
    terminals: more.terminals ?? [],
  })

  const { keptId, isInUse = false } = more
  return elsewhereOf(view, 'page', tab, keptId === undefined ? null : { id: keptId, isInUse }, more.putAway ?? [])
}

const nameOf = (tab: 'needsYou' | 'findings', others: SessionSummary[], keptId?: string) =>
  elsewhere(tab, others, { keptId }).next?.sessionName

describe('elsewhereOf', () => {
  test('Asks leads with the ask that waits longest, and Finds with an issue before an older opportunity', () => {
    const late = session('late', { asks: [ask('question', 50)] })
    const early = session('early', { asks: [ask('question', 20)] })
    expect(nameOf('needsYou', [late, early])).toBe('early')

    const hint = session('hint', { findings: [finding('opportunity', 1)] })
    const bug = session('bug', { findings: [finding('opportunity', 3), finding('issue', 50)] })
    const oldBug = session('old bug', { findings: [finding('issue', 40)] })
    expect(nameOf('findings', [hint, bug, oldBug])).toBe('old bug')
    expect(nameOf('findings', [hint])).toBe('hint')
  })

  test('the row shown stays the next one while it waits', () => {
    const late = session('late', { asks: [ask('question', 50)] })
    const early = session('early', { asks: [ask('question', 20)] })
    const keptId = elsewhere('needsYou', [late]).next?.id
    expect(nameOf('needsYou', [late, early], keptId)).toBe('late')
    expect(nameOf('needsYou', [early], keptId)).toBe('early')
  })

  test('it leaves out the page’s own session and those under it, and sessions that ended or can’t be reached', () => {
    const waiting = { asks: [ask('task', 5)], findings: [finding('issue', 5)] }
    const others = [
      session('agent', { ...waiting, explicitParentKey: 'page' }),
      session('its agent', { ...waiting, explicitParentKey: 'agent' }),
      session('ended', { ...waiting, state: 'ended' }),
      session('away', { ...waiting, state: 'unreachable' }),
    ]

    expect(elsewhere('needsYou', others).next).toBeNull()
    expect(elsewhere('findings', others).next).toBeNull()
  })

  test('the row the person uses stays while its session can’t be reached', () => {
    const waiting = { asks: [ask('question', 20)] }
    const keptId = elsewhere('needsYou', [session('away', waiting)]).next?.id
    const others = [session('away', { ...waiting, state: 'unreachable' }), session('b', { asks: [ask('task', 50)] })]

    expect(elsewhere('needsYou', others, { keptId, isInUse: true }).next?.sessionName).toBe('away')
    expect(elsewhere('needsYou', others, { keptId }).next?.sessionName).toBe('b')
  })

  test('nothing waits anywhere only once every session was read and could be reached', () => {
    const quiet = session('quiet')
    expect(elsewhere('needsYou', [quiet]).isNothingAnywhere).toBe(true)
    expect(elsewhere('needsYou', [quiet], { unread: ['quiet'] })).toMatchObject({ isNothingAnywhere: false, unread: 1 })
    expect(elsewhere('needsYou', [session('away', { state: 'unreachable' })]).isNothingAnywhere).toBe(false)
    expect(elsewhere('needsYou', [session('a', { asks: [ask('task', 5)] })]).isNothingAnywhere).toBe(false)
    const underPage = session('agent', { asks: [ask('task', 5)], explicitParentKey: 'page' })
    expect(elsewhere('needsYou', [underPage]).isNothingAnywhere).toBe(false)
  })

  test('a row put away is passed over until it asks something else, whatever its age, and is dropped once it is gone', () => {
    const asked = { ...ask('question', 20), title: 'Which port?' }
    const first = (row: SummaryAsk) => session('first', { asks: [row] })
    const second = session('second', { asks: [ask('question', 50)] })
    const { next } = elsewhere('needsYou', [first(asked), second])
    if (next?.sessionName !== 'first') throw new Error('the older ask does not lead')
    const putAway = [{ id: next.id, sessionKey: next.sessionKey, asked: askedBy(next), at: 60 }]
    const after = (row: SummaryAsk) => elsewhere('needsYou', [first(row), second], { putAway })

    expect(after(asked).next?.sessionName).toBe('second')
    expect(after({ ...asked, at: 10, rowVersion: 'v2' }).next?.sessionName).toBe('second')
    expect(after({ ...asked, options: ['3000', '8080'] }).next?.sessionName).toBe('first')
    expect(after(asked).gone).toEqual([])
    expect(elsewhere('needsYou', [session('first'), second], { putAway }).gone).toEqual([next.id])
    expect(elsewhere('needsYou', [session('first'), second], { putAway, unread: ['first'] }).gone).toEqual([])
    expect(elsewhere('needsYou', [first(asked)], { putAway })).toMatchObject({ next: null, isNothingAnywhere: false })
  })

  test('a new permission prompt with the same words is not the one put away', () => {
    const at = (time: number) => [session('only', { asks: [ask('permission', time)] })]
    const { next } = elsewhere('needsYou', at(20))
    if (next === null) throw new Error('no row leads')
    const putAway = [{ id: next.id, sessionKey: next.sessionKey, asked: askedBy(next), at: 30 }]
    const samePrompt = { ...ask('permission', 40), id: 'permission-20' }

    expect(elsewhere('needsYou', at(20), { putAway }).next).toBe(null)
    expect(elsewhere('needsYou', [session('only', { asks: [samePrompt] })], { putAway }).next?.id).toBe(next.id)
  })

  test('an agent put away stays away while it waits, whatever its session says of it, and comes back when it stops again', () => {
    const waits = (summary: string, stateSince: number | null, putAway: PutAway[] = []) => {
      const helper = { name: 'Docs', status: 'working' as const, summary, ref: 'docs' }
      const where = { address: 't4', host: 'local', ref: 'docs', sessionKey: null }
      const terminals = [{ ...where, isBlocked: true, stateSince }]
      return elsewhere('needsYou', [session('starter', { delegates: [helper] })], { putAway, terminals }).next
    }
    const next = waits('Writes the guide', 20)
    if (next === null) throw new Error('no row leads')
    const putAway = [{ id: next.id, sessionKey: next.sessionKey, asked: askedBy(next), at: 30 }]

    expect(waits('Writes the last page', 20, putAway)).toBe(null)
    expect(waits('Writes the guide', 40, putAway)?.id).toBe(next.id)

    const untimed = waits('Writes the guide', null)
    if (untimed === null) throw new Error('no row leads')
    const untimedAway = [{ id: untimed.id, sessionKey: untimed.sessionKey, asked: askedBy(untimed), at: 30 }]
    expect(waits('Writes the guide', null, untimedAway)?.id).toBe(next.id)
  })
})

test('a session has had rows for a tab while it holds one or once one closed', () => {
  const { ledger } = emptySession()
  const closed = [{ id: 'q1' }] as unknown as typeof ledger.closed
  expect(hasHadRows(ledger, 'needsYou')).toBe(false)
  expect(hasHadRows({ ...ledger, closed }, 'needsYou')).toBe(true)
  expect(hasHadRows({ ...ledger, closed }, 'findings')).toBe(false)
})
