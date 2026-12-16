import { expect, test } from 'bun:test'

import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { sessionSummaryOf } from '../../core/remote/summary'
import { findCoordinatorRoots } from '../bridge/coordinator-roots'
import type { ParentClaims } from '../../core/remote/session-parent'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { SCOPE_ALL_ID } from '../view-limits'

const herdrBindings = (list: readonly { id: string; session: string }[]) => (id: string) => {
  const found = list.find(e => e.id === id)
  return (
    found && {
      binding: {
        source: 'herdr' as const,
        socket: 's',
        appHome: '/app',
        session: found.session,
        terminal: `t-${found.session}`,
      },
      discoveryOrder: list.indexOf(found),
    }
  )
}

function sampleSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  const sessionId = overrides.sessionId ?? 's1'
  return {
    format: 1,
    sessionKey: overrides.sessionKey ?? sessionKeyOf('herdr', 'local', sessionId),
    sessionId,
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: overrides.name ?? sessionId,
    project: '/repo',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'waiting',
    writtenAt: 1_000,
    pid: 100,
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
    capabilities: { canFocus: false, remoteActions: ['answer', 'done', 'dismiss', 'type', 'explain', 'address'] },
    ...overrides,
  }
}

test('Exact scoped Explain button ordering, remoteActions gating, and feedback/Explain again projection', () => {
  const now = 2_000_000
  const base = emptySession()
  const answeredExplainSession = {
    ...base,
    turns: { count: 2, active: false },
    ledger: {
      ...base.ledger,
      items: [
        {
          id: 'i1',
          kind: 'question' as const,
          label: '1',
          ask: 'Ship scoped Explain?',
          context: null,
          options: ['Yes', 'No'],
          rec: 'Yes',
          helps: [],
          turn: 1,
          at: now - 500,
          from: 'record' as const,
        },
        {
          id: 'i2',
          kind: 'task' as const,
          label: '2',
          ask: 'Audit feedback tone',
          context: null,
          options: [],
          rec: null,
          helps: [],
          turn: 1,
          at: now - 400,
          from: 'record' as const,
        },
      ],
      findings: [
        {
          id: 'f1',
          kind: 'issue' as const,
          title: 'Missing explain button in findings',
          detail: 'Observed during audit',
          path: null,
          at: now - 300,
        },
      ],
    },
    lastActions: {
      i1: { action: 'explain', text: 'Explain', kind: 'talk' as const, at: now - 100, turnsStarted: 0 },
      i2: { action: 'explain', text: 'Explain', kind: 'talk' as const, at: now - 200, turnsStarted: 2 },
    },
  }
  const v = sessionView(answeredExplainSession as never, now, 60_000, NO_HOLDS, {})
  const withExplain = sessionSummaryOf({
    sessionKey: 'herdr:local:with-exp',
    sessionId: 'with-exp',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'With Explain',
    project: '/repo',
    agent: 'Claude',
    writtenAt: now,
    session: answeredExplainSession as never,
    view: v,
    remoteActions: ['answer', 'done', 'dismiss', 'type', 'explain', 'address'],
  })
  const withoutExplain = sampleSummary({
    sessionId: 'no-exp',
    name: 'No Explain',
    asks: withExplain.asks,
    findings: withExplain.findings,
    capabilities: { canFocus: false, remoteActions: ['answer', 'done', 'dismiss', 'type', 'address'] },
  })

  const snapWith = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [withExplain], now })
  const qRow = snapWith.view.asks.find(a => a.title === 'Ship scoped Explain?')
  if (!qRow) throw new Error('Missing qRow')
  expect(qRow.actions.map(a => a.label)).toEqual(['Yes (recommended)', 'No', 'Reply', 'Explain', 'Dismiss'])
  expect(qRow.feedback).toBe('Explaining…')
  expect(qRow.feedbackTone).toBe('muted')
  const pending = qRow.actions.find(a => a.label === 'Explain')
  if (!pending) throw new Error('Missing pending Explain')
  expect(pending).toMatchObject({ out: true, disabled: true, pendingText: 'Explaining…' })
  expect(snapWith.actions.has(pending.key)).toBe(false)

  const tRow = snapWith.view.asks.find(a => a.title === 'Audit feedback tone')
  if (!tRow) throw new Error('Missing tRow')
  expect(tRow.actions.map(a => a.label)).toEqual(['Done', 'Reply', 'Explain again', 'Dismiss'])

  const fRow = snapWith.view.findings[0]
  if (!fRow) throw new Error('Missing fRow')
  expect(fRow.actions.map(a => a.label)).toEqual(['Fix', 'Reply', 'Explain', 'Dismiss'])

  const snapWithout = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [withoutExplain], now })
  expect(snapWithout.view.asks[0]?.actions.map(a => a.label)).toEqual(['Yes (recommended)', 'No', 'Reply', 'Dismiss'])
  expect(snapWithout.view.findings[0]?.actions.map(a => a.label)).toEqual(['Fix', 'Reply', 'Dismiss'])
})

test('Exact multi-session Status keeps inline asks and findCoordinatorRoots excludes delegate-only coordinators', () => {
  const now = 3_000_000
  const coord = sampleSummary({
    sessionId: 'c1',
    name: 'Single Coord',
    role: 'coordinator',
    asks: [
      {
        id: 'q1',
        kind: 'question',
        title: 'Ask on coord',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 10,
        holdsUp: [],
        actions: [],
      },
    ],
  })
  const del = sampleSummary({
    sessionId: 'd1',
    name: 'Delegate Only',
    role: 'delegate',
    explicitParentKey: coord.sessionKey,
  })
  const multi = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [coord, del], now })
  const coordStatus = multi.view.statusRows.find(r => r.id === `scoped-node ${coord.sessionKey}`)
  if (!coordStatus) throw new Error('Missing coordStatus')
  expect(coordStatus.hasChildren).toBe(true)
  expect(coordStatus.foldCount).toBe(2)
  expect(multi.view.statusRows.find(r => r.kind === 'ask')?.ask).toBe(multi.view.asks[0]?.id)

  const soloNoDel = { ...coord, sessionId: 'solo', sessionKey: sessionKeyOf('herdr', 'local', 'solo') }
  const soloMulti = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [soloNoDel, del], now })
  const soloNode = soloMulti.view.statusRows.find(r => r.id === `scoped-node ${soloNoDel.sessionKey}`)
  if (!soloNode) throw new Error('Missing soloNode')
  expect(soloNode.hasChildren).toBe(true)
  expect(soloNode.foldCount).toBe(1)

  const single = projectScopedSnapshot({
    scopeId: coord.sessionKey,
    summaries: [coord],
    now,
  })
  expect(single.view.statusRows.some(r => r.kind === 'ask' && r.actions.some(a => a.action === 'toggle-ask'))).toBe(
    true,
  )

  const entries = [
    {
      id: 'c1-id',
      session: 'c1',
      location: 'local',
      host: 'local',
      project: '/repo',
      name: 'Single Coord',
      agent: 'Claude',
      state: 'waiting' as const,
      reason: '',
      asks: 1,
      attention: 'Asks 1',
      fresh: true,
      readOnly: false,
      duplicate: false,
    },
    {
      id: 'd1-id',
      session: 'd1',
      location: 'local',
      host: 'local',
      project: '/repo',
      name: 'Delegate Only',
      agent: 'Claude',
      state: 'running' as const,
      reason: '',
      asks: 0,
      attention: '',
      fresh: true,
      readOnly: false,
      duplicate: false,
    },
  ]
  const meta = new Map<string, ParentClaims>([
    ['c1-id', { role: 'coordinator', labels: [], herdr: null, domain: null }],
    ['d1-id', { role: 'delegate', labels: ['c1'], herdr: 'c1', domain: null }],
  ])
  expect(findCoordinatorRoots(entries, meta, herdrBindings(entries))).toEqual([])
  meta.set('d1-id', { role: 'coordinator', labels: ['c1'], herdr: null, domain: null })
  expect(findCoordinatorRoots(entries, meta, herdrBindings(entries)).map(r => r.catalogId)).toEqual(['c1-id'])
})
