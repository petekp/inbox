import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { buildScopedView } from '../core/view/scoped-view'
import { askLines } from '../core/view/scoped-from'
import { groupScopedAsks } from '../core/view/scoped-groups'
import type { ScopedAskRow } from '../core/view/scoped-view'
import { resumeAllHeading, resumeNote, showsResumeResult, stopResumeLine } from '../core/view/scoped-resume'
import { isResumeRequested, RESUME_TEXT } from '../core/view/banners'
import { refusal, rowVersion } from '../core/domain/preconditions'
import { sessionSummaryOf, summaryAskCount } from '../core/remote/summary'
import { sessionView } from '../core/view/session-view'
import { emptySession } from '../core/view/session-files'
import { FOLD_QUIET_MS, SETTLED_MS } from '../core/view/timing'
import type { SessionKey } from '../core/domain/session-tree'
import type { LastAction, Session } from '../types'

const stop = (id: string, stopKind: SummaryAsk['stopKind']): SummaryAsk => ({
  id: 'session',
  kind: 'stop',
  title: `Stopped ${id}`,
  context: null,
  options: [],
  rec: null,
  recReason: null,
  isDesignChoice: false,
  desktopOnly: false,
  at: 1_000,
  holdsUp: [],
  actions: ['Resume'],
  stopKind,
  lastResume: null,
})

function stopped(sessionId: string, stopKind: SummaryAsk['stopKind']): SessionSummary {
  return {
    format: 1,
    sessionKey: sessionKeyOf('herdr', 'local', sessionId),
    sessionId,
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'waiting',
    writtenAt: 1_000,
    pid: null,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: true,
    stopReason: null,
    counts: { needsYou: 1, findings: 0, prs: 0 },
    asks: [stop(sessionId, stopKind)],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['resume'] },
  }
}

describe('the row of a stopped session', () => {
  const lead = { ...stopped('lead', 'usage-limit'), name: 'harbor' }
  const searching = {
    ...stopped('search', 'usage-limit'),
    name: 'harbor [Search finds old trips]',
    explicitParentKey: lead.sessionKey,
  }
  const linesIn = (scope: Parameters<typeof buildScopedView>[0]['scope']) =>
    buildScopedView({ summaries: [lead, searching], scope, mode: 'desktop' }).asks.map(r => {
      const { title, under } = askLines(r)
      return { title, under }
    })

  test('has the session’s own name as its title beside rows of others, with why it stopped under it', () => {
    expect(linesIn({ kind: 'fleet', rootKey: lead.sessionKey })).toEqual(
      expect.arrayContaining([
        { title: 'Search finds old trips', under: 'Stopped search' },
        { title: 'Stopped lead', under: null },
      ]),
    )
    expect(linesIn({ kind: 'all' })).toContainEqual({ title: 'harbor', under: 'Stopped lead' })
  })

  test('says only why it stopped on a page that names it', () => {
    expect(linesIn({ kind: 'session', sessionKey: searching.sessionKey })).toEqual([
      { title: 'Stopped search', under: null },
    ])
  })
})

describe('scoped Resume all', () => {
  test('multi-session scopes put API error stops first in their own group, and one session keeps its stop in place', () => {
    const summaries = [
      stopped('limit', 'usage-limit'),
      stopped('overloaded', 'api-error'),
      stopped('reset', 'api-error'),
    ]
    const groupsIn = (scope: Parameters<typeof groupScopedAsks>[1] & object) =>
      groupScopedAsks(buildScopedView({ summaries, scope, mode: 'desktop' }).asks, scope)

    const all = groupsIn({ kind: 'all' })
    expect(all[0]?.id).toBe('api-error-stops')
    expect(all[0]?.title).toBe('Stopped by an API error')
    expect(all[0]?.rows.map(r => r.sessionKey).sort()).toEqual([
      sessionKeyOf('herdr', 'local', 'overloaded'),
      sessionKeyOf('herdr', 'local', 'reset'),
    ])
    expect(all.slice(1).flatMap(g => g.rows.map(r => r.sessionKey))).toEqual([sessionKeyOf('herdr', 'local', 'limit')])

    const one = { kind: 'session' as const, sessionKey: sessionKeyOf('herdr', 'local', 'overloaded') }
    expect(groupsIn(one).map(g => g.id)).not.toContain('api-error-stops')
  })
})

const apiStop = (at: number): Session['stop'] => ({
  kind: 'api-error',
  apiError: { cause: 'overloaded', text: null },
  detail: 'overloaded_error',
  resets: null,
  at,
})

function stoppedSession(stopAt: number, turnsStarted: number, last: LastAction | null = null): Session {
  const s = emptySession()
  return {
    ...s,
    stop: apiStop(stopAt),
    lastActions: last ? { session: last } : {},
    presence: { ...s.presence, turnsStarted },
  }
}

const summaryOf = (s: Session, now: number) =>
  sessionSummaryOf({
    sessionKey: sessionKeyOf('herdr', 'local', 's'),
    sessionId: 's',
    provider: 'herdr',
    client: 'antigravity',
    host: 'local',
    name: 's',
    project: null,
    agent: 'agy',
    writtenAt: now,
    session: s,
    view: sessionView(s, now, SETTLED_MS),
    remoteActions: ['resume'],
  })

const stopAskOf = (s: Session, now: number): SummaryAsk => {
  const ask = summaryOf(s, now).asks.find(a => a.kind === 'stop')
  if (!ask) throw new Error('expected the stop ask')
  return ask
}

const askRow = (key: SessionKey, ask: SummaryAsk): ScopedAskRow => ({
  key: `${key}/${ask.id}`,
  sessionKey: key,
  sessionName: key,
  parentName: null,
  shortName: 'Session',
  stoppedName: null,
  lineage: [],
  lineageKeys: [],
  host: 'local',
  shownAgent: null,
  goal: null,
  tier: 1,
  ask,
  canFocus: false,
  autoExpand: false,
  remoteActions: ['resume'],
})

describe('Resume preconditions and results', () => {
  test('a Resume drawn for one API error is refused once the session resumed and stopped on another', () => {
    const first = stoppedSession(1_000, 3)
    const drawn = stopAskOf(first, 2_000).rowVersion
    expect(drawn).toBe(rowVersion(first, 'session'))
    if (drawn === null || drawn === undefined) throw new Error('expected the stop row to carry its version')
    const when = [{ kind: 'row-version' as const, row: 'session', version: drawn }]

    expect(refusal(first, when, 2_000)).toBeNull()
    expect(refusal(stoppedSession(5_000, 4), when, 6_000)).toBe('This changed before your press. Nothing was sent.')
  })

  test('an unconfirmed Resume stops reading Resuming: the stop offers Resume again and says delivery is unknown', () => {
    const unconfirmed: LastAction = {
      kind: 'handoff',
      action: 'resume',
      text: 'Resume',
      at: 1_500,
      turnsStarted: 3,
      delivery: { state: 'unconfirmed', message: RESUME_TEXT },
    }
    const s = stoppedSession(1_000, 3, unconfirmed)
    expect(isResumeRequested(s)).toBe(false)
    const ask = stopAskOf(s, 70_000)
    expect(ask.actions).toEqual(['Resume'])
    const key = sessionKeyOf('herdr', 'local', 's')
    const row = askRow(key, ask)
    expect(stopResumeLine(row)).toEqual({ text: 'Not confirmed: Resume', tone: 'muted' })

    const press = {
      sessions: [{ sessionKey: key, stopAt: 1_000, lastResumeAt: null, rowVersion: null }],
      resultShownAt: null,
    }
    const look = { isOut: () => false, failure: () => null, isUnconfirmed: () => false, isLive: () => true }
    expect(resumeAllHeading([row], press, look, 70_000).result).toEqual([{ text: '1 not confirmed', tone: 'muted' }])
  })

  test('Resume all counts a session that disappeared before a read showed it resume as not confirmed', () => {
    const kept = sessionKeyOf('herdr', 'local', 'kept')
    const gone = sessionKeyOf('herdr', 'local', 'gone')
    const press = {
      sessions: [
        { sessionKey: kept, stopAt: 1_000, lastResumeAt: null, rowVersion: null },
        { sessionKey: gone, stopAt: 1_000, lastResumeAt: null, rowVersion: null },
      ],
      resultShownAt: null,
    }
    const look = {
      isOut: () => false,
      failure: () => null,
      isUnconfirmed: () => false,
      isLive: (key: SessionKey) => key === kept,
    }
    expect(resumeAllHeading([], press, look, 2_000).result).toEqual([
      { text: '✓ Resumed 1', tone: 'done' },
      { text: '1 not confirmed', tone: 'muted' },
    ])
  })
})

describe('Resume all on a session the look cannot confirm', () => {
  const key = sessionKeyOf('herdr', 'm2', 's')
  const press = {
    sessions: [{ sessionKey: key, stopAt: 1_000, lastResumeAt: null, rowVersion: null }],
    resultShownAt: null,
  }
  const row = (lastResume: SummaryAsk['lastResume'] = null) => askRow(key, { ...stop('s', 'api-error'), lastResume })
  const lookWith = (o: { isOut?: boolean; isUnconfirmed?: boolean; isLive?: boolean }) => ({
    isOut: () => o.isOut ?? false,
    failure: () => (o.isUnconfirmed ? 'Remote host did not confirm write.' : null),
    isUnconfirmed: () => o.isUnconfirmed ?? false,
    isLive: () => o.isLive ?? true,
  })
  const NOT_CONFIRMED = [{ text: '1 not confirmed', tone: 'muted' }]

  test('its result stays past its time while the person uses the list, and goes once they stop', () => {
    const shown = { ...press, resultShownAt: 0 }
    const listInput = { since: SETTLED_MS - 1_000, last: SETTLED_MS + 500 }
    expect(showsResumeResult(shown, SETTLED_MS + 1_000)).toBe(false)
    expect(showsResumeResult(shown, SETTLED_MS + 1_000, listInput)).toBe(true)
    expect(resumeAllHeading([], shown, lookWith({}), SETTLED_MS + 1_000, listInput).isResultShown).toBe(true)
    expect(showsResumeResult(shown, listInput.last + FOLD_QUIET_MS, listInput)).toBe(false)
  })

  test('a Resume still out to a session the look can no longer read is not confirmed, and one it reads stays out', () => {
    expect(resumeAllHeading([row()], press, lookWith({ isOut: true, isLive: false }), 2_000).result).toEqual(
      NOT_CONFIRMED,
    )
    expect(resumeAllHeading([row()], press, lookWith({ isOut: true }), 2_000).button?.isOut).toBe(true)
  })

  test('a Resume its host recorded on a session the look can no longer read is not confirmed', () => {
    const recorded = { at: 1_500, failure: null }
    expect(resumeAllHeading([row(recorded)], press, lookWith({ isLive: false }), 2_000).result).toEqual(NOT_CONFIRMED)
  })

  test('a Resume whose write the host did not confirm is not confirmed rather than failed', () => {
    expect(resumeAllHeading([row()], press, lookWith({ isUnconfirmed: true }), 2_000).result).toEqual(NOT_CONFIRMED)
  })

  test('a failure its host recorded since the press wins over a write the look could not confirm', () => {
    const recorded = { at: 1_500, failure: 'The agent was not running.' }
    expect(resumeAllHeading([row(recorded)], press, lookWith({ isUnconfirmed: true }), 2_000).result).toEqual([
      { text: '1 failed', tone: 'error' },
    ])
  })
})

describe('the note under a stop’s Resume', () => {
  const saved = (o: { pressedAt?: number | null; isUnconfirmed?: boolean; failure?: string | null }) => ({
    pressedAt: o.pressedAt ?? null,
    isSent: false,
    isUnconfirmed: o.isUnconfirmed ?? false,
    failure: o.failure ?? null,
  })
  const unsaved = { stopAt: 100, at: 300, text: 'Not sent: disk full' }

  test('a saved press its host could not confirm reads Not confirmed, in the muted tone', () => {
    expect(resumeNote(100, saved({ pressedAt: 200, isUnconfirmed: true }), null)).toEqual({
      text: 'Not confirmed: Resume',
      tone: 'muted',
    })
  })

  test('a later press the look could not save shows its own failure over the saved press', () => {
    expect(resumeNote(100, saved({ pressedAt: 200, isUnconfirmed: true }), unsaved)).toEqual({
      text: 'Not sent: disk full',
      tone: 'error',
    })
    expect(resumeNote(100, saved({ pressedAt: 200, failure: 'refused' }), unsaved)?.text).toBe('Not sent: disk full')
  })

  test('a press saved since the failed one, from any look, shows its own result', () => {
    expect(resumeNote(100, saved({ pressedAt: 400, isUnconfirmed: true }), unsaved)?.text).toBe('Not confirmed: Resume')
    expect(resumeNote(100, saved({ pressedAt: 400, failure: 'refused' }), unsaved)?.text).toBe('Not sent: refused')
    expect(resumeNote(100, { ...saved({ pressedAt: 400 }), isSent: true }, unsaved)).toBeNull()
  })

  test('a failure kept for an earlier stop shows nothing', () => {
    expect(resumeNote(500, saved({}), unsaved)).toBeNull()
  })
})

test('a session list counts a stopped session’s stop among its asks, as the session’s summary lists it', () => {
  const s = stoppedSession(1_000, 3)
  const view = sessionView(s, 2_000, SETTLED_MS)

  expect(summaryAskCount(s, view, null, 'agy')).toBe(summaryOf(s, 2_000).asks.length)
  expect(summaryAskCount(s, view, null, 'agy')).toBe(1)
})
