import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { SessionSummary, SummaryAsk, SummaryFinding } from '../core/domain/session-tree'
import { elsewhereOf, hasHadRows } from '../core/view/next-session'
import { buildScopedView } from '../core/view/scoped-view'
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
  more: { keptId?: string; isInUse?: boolean; unread?: string[] } = {},
) {
  const page = session('page')
  const view = buildScopedView({
    summaries: [page, ...others],
    scope: { kind: 'all' },
    unreadSessionKeys: more.unread ?? [],
  })

  const { keptId, isInUse = false } = more
  return elsewhereOf(view, 'page', tab, keptId === undefined ? null : { id: keptId, isInUse })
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
})

test('a session has had rows for a tab while it holds one or once one closed', () => {
  const { ledger } = emptySession()
  const closed = [{ id: 'q1' }] as unknown as typeof ledger.closed
  expect(hasHadRows(ledger, 'needsYou')).toBe(false)
  expect(hasHadRows({ ...ledger, closed }, 'needsYou')).toBe(true)
  expect(hasHadRows({ ...ledger, closed }, 'findings')).toBe(false)
})
