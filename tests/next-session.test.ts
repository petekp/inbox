import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  buildSessionTree,
  type SessionSummary,
  type SummaryAsk,
  type SummaryFinding,
} from '../core/domain/session-tree'
import { nextSession } from '../core/view/next-session'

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

function nextFrom(tab: 'needsYou' | 'findings', others: SessionSummary[], unreadable: string[] = []) {
  const sessions = {
    tree: buildSessionTree([session('page', { asks: [ask('task', 1)] }), ...others]),
    isUnreadable: (key: string) => unreadable.includes(key),
  }

  return nextSession(sessions, 'page', tab)
}

describe('nextSession', () => {
  test('Asks points to the session whose ask waits longest, with that ask’s time', () => {
    const others = [
      session('late', { asks: [ask('question', 50)] }),
      session('early', { asks: [ask('task', 90), ask('task', 20)] }),
    ]

    expect(nextFrom('needsYou', others)).toEqual({ sessionKey: 'early', name: 'early', what: '2 tasks', at: 20 })
  })

  test('Finds points to a session with an issue before an older opportunity, then to the oldest', () => {
    const hint = session('hint', { findings: [finding('opportunity', 1), finding('opportunity', 2)] })
    const bug = session('bug', { findings: [finding('opportunity', 3), finding('issue', 50)] })
    const oldBug = session('old bug', { findings: [finding('issue', 40)] })

    expect(nextFrom('findings', [hint, bug, oldBug])?.name).toBe('old bug')
    expect(nextFrom('findings', [hint, bug])).toEqual({ sessionKey: 'bug', name: 'bug', what: '1 issue', at: null })
    expect(nextFrom('findings', [hint])?.what).toBe('2 opportunities')
  })

  test('it names what waits by its kind, and a stop or a dialog before the rest', () => {
    const whatOf = (...asks: SummaryAsk[]) => nextFrom('needsYou', [session('a', { asks })])?.what

    expect(whatOf(ask('question', 5))).toBe('1 question')
    expect(whatOf(ask('question', 5), ask('task', 6), ask('task', 7))).toBe('3 asks')
    expect(whatOf(ask('question', 5), ask('stop', 6))).toBe('Stopped')
    expect(whatOf(ask('question', 5), ask('permission', 6))).toBe('Waits in its terminal')
  })

  test('an ask with no known time has no age', () => {
    expect(nextFrom('needsYou', [session('a', { asks: [ask('task', 0)] })])?.at).toBeNull()
  })

  test('it leaves out the page’s own session and those under it, and sessions that ended or cannot be read', () => {
    const waiting = { asks: [ask('task', 5)], findings: [finding('issue', 5)] }
    const others = [
      session('agent', { ...waiting, explicitParentKey: 'page' }),
      session('its agent', { ...waiting, explicitParentKey: 'agent' }),
      session('ended', { ...waiting, state: 'ended' }),
      session('away', { ...waiting, state: 'unreachable' }),
      session('damaged', waiting),
    ]

    expect(nextFrom('needsYou', others, ['damaged'])).toBeNull()
    expect(nextFrom('findings', others, ['damaged'])).toBeNull()
    expect(nextFrom('needsYou', others)?.name).toBe('damaged')
  })
})
