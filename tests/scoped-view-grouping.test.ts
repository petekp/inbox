import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { groupScopedAsks, groupScopedFindings, scopedSubLineage } from '../core/view/scoped-groups'
import { buildScopedView, type ScopedAskRow } from '../core/view/scoped-view'

function ask(overrides: Partial<SummaryAsk> = {}): SummaryAsk {
  return {
    id: 'q1',
    kind: 'question',
    title: 'Proceed?',
    context: null,
    options: ['Yes', 'No'],
    rec: 'Yes',
    recReason: null,
    isDesignChoice: false,
    desktopOnly: false,
    at: 1_000,
    holdsUp: [],
    actions: ['Yes', 'No'],
    ...overrides,
  }
}

function makeSummary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  const sessionId = overrides.sessionId ?? 's1'
  const host = overrides.host ?? 'local'
  const provider = overrides.provider ?? 'local'
  return {
    format: 1,
    sessionKey: overrides.sessionKey ?? sessionKeyOf(provider, host, sessionId),
    sessionId,
    provider,
    client: 'claude-code',
    host,
    name: sessionId,
    project: '/repo/app',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'idle',
    writtenAt: 1_000,
    pid: 1,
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
  }
}

describe('scoped-view grouping & sub-lineage', () => {
  test('merges root + descendants in All scope, groups next level down in Group scope, and trims sub-lineage', () => {
    const meta = makeSummary({
      sessionId: 'meta',
      name: 'Release Meta',
      role: 'coordinator',
      state: 'waiting',
      asks: [ask({ id: 'q-meta', title: 'Coordinate release?', at: 100 })],
      findings: [{ id: 'f-meta', kind: 'issue', title: 'Meta blocker', detail: null, path: null, at: 100 }],
    })
    const web = makeSummary({
      sessionId: 'web',
      name: 'Web Coord',
      role: 'coordinator',
      explicitParentKey: meta.sessionKey,
      state: 'waiting',
      asks: [ask({ id: 'q-web', title: 'Ship web?', at: 300 })],
      findings: [{ id: 'f-web', kind: 'issue', title: 'Web warning', detail: null, path: null, at: 300 }],
    })
    const webWorker = makeSummary({
      sessionId: 'web-worker',
      name: 'CSS Worker',
      role: 'delegate',
      explicitParentKey: web.sessionKey,
      state: 'waiting',
      asks: [ask({ id: 'q-worker', title: 'Keep fallback?', at: 250 })],
      findings: [{ id: 'f-worker', kind: 'opportunity', title: 'Simplify tokens', detail: null, path: null, at: 250 }],
    })
    const api = makeSummary({
      sessionId: 'api',
      name: 'API Coord',
      role: 'coordinator',
      explicitParentKey: meta.sessionKey,
      state: 'waiting',
      asks: [ask({ id: 'q-api', title: 'Bump schema?', at: 200 })],
      findings: [{ id: 'f-api', kind: 'issue', title: 'API timeout', detail: null, path: null, at: 200 }],
    })

    const allView = buildScopedView({ summaries: [meta, web, webWorker, api], scope: { kind: 'all' } })
    const allAskGroups = groupScopedAsks(allView.asks, { kind: 'all' })
    expect(allAskGroups.map(g => [g.title, Boolean(g.direct), g.sessionKey, g.rows.map(r => r.ask.id)])).toEqual([
      ['Release Meta', false, meta.sessionKey, ['q-web', 'q-worker', 'q-api', 'q-meta']],
    ])
    const allFindingGroups = groupScopedFindings(allView.findings, { kind: 'all' })
    expect(
      allFindingGroups.map(g => [g.title, Boolean(g.direct), g.sessionKey, g.rows.map(r => r.finding.id)]),
    ).toEqual([['Release Meta', false, meta.sessionKey, ['f-web', 'f-api', 'f-meta', 'f-worker']]])

    const byId = (rows: readonly ScopedAskRow[], id: string) => {
      const row = rows.find(r => r.ask.id === id)
      if (!row) throw new Error('Missing ask ' + id)
      return row
    }
    expect(scopedSubLineage(byId(allView.asks, 'q-meta'), allAskGroups[0])).toEqual([])
    expect(scopedSubLineage(byId(allView.asks, 'q-web'), allAskGroups[0])).toEqual(['Web Coord'])
    const worker = byId(allView.asks, 'q-worker')
    expect(scopedSubLineage(worker, allAskGroups[0])).toEqual(['Web Coord', 'CSS Worker'])
    expect(scopedSubLineage({ ...worker, sessionName: meta.name }, allAskGroups[0])).toEqual(['Web Coord', meta.name])

    const metaFleet = buildScopedView({
      summaries: [meta, web, webWorker, api],
      scope: { kind: 'fleet', rootKey: meta.sessionKey },
    })
    const metaAskGroups = groupScopedAsks(metaFleet.asks, metaFleet.scope)
    expect(metaAskGroups.map(g => [g.title, Boolean(g.direct), g.sessionKey, g.rows.map(r => r.ask.id)])).toEqual([
      ['Asks', true, undefined, ['q-meta']],
      ['Web Coord', false, web.sessionKey, ['q-web', 'q-worker']],
      ['API Coord', false, api.sessionKey, ['q-api']],
    ])
    const metaFindingGroups = groupScopedFindings(metaFleet.findings, metaFleet.scope)
    expect(
      metaFindingGroups.map(g => [g.title, Boolean(g.direct), g.sessionKey, g.rows.map(r => r.finding.id)]),
    ).toEqual([
      ['Findings', true, undefined, ['f-meta']],
      ['Web Coord', false, web.sessionKey, ['f-web', 'f-worker']],
      ['API Coord', false, api.sessionKey, ['f-api']],
    ])

    expect(scopedSubLineage(byId(metaFleet.asks, 'q-meta'), metaAskGroups[0])).toEqual([])
    expect(scopedSubLineage(byId(metaFleet.asks, 'q-web'), metaAskGroups[1])).toEqual([])
    expect(scopedSubLineage(byId(metaFleet.asks, 'q-worker'), metaAskGroups[1])).toEqual(['CSS Worker'])

    const webFleet = buildScopedView({
      summaries: [meta, web, webWorker, api],
      scope: { kind: 'fleet', rootKey: web.sessionKey },
    })
    expect(
      groupScopedAsks(webFleet.asks, webFleet.scope).map(g => [
        g.title,
        Boolean(g.direct),
        g.sessionKey,
        g.rows.map(r => r.ask.id),
      ]),
    ).toEqual([
      ['Asks', true, undefined, ['q-web']],
      ['CSS Worker', false, webWorker.sessionKey, ['q-worker']],
    ])
    expect(
      groupScopedFindings(webFleet.findings, webFleet.scope).map(g => [
        g.title,
        Boolean(g.direct),
        g.sessionKey,
        g.rows.map(r => r.finding.id),
      ]),
    ).toEqual([
      ['Findings', true, undefined, ['f-web']],
      ['CSS Worker', false, webWorker.sessionKey, ['f-worker']],
    ])
  })

  test('sorts questions before tasks, newest first, and prioritizes question/issue groups over task/opportunity-only groups', () => {
    const taskOnly = makeSummary({
      sessionId: 'tasks-only',
      name: 'Preview',
      state: 'waiting',
      asks: [
        ask({ id: 't-old', kind: 'task', title: 'Old task', options: [], rec: null, at: 100 }),
        ask({ id: 't-new', kind: 'task', title: 'Newer task', options: [], rec: null, at: 900 }),
      ],
      findings: [{ id: 'opp-new', kind: 'opportunity', title: 'Polish spacing', detail: null, path: null, at: 900 }],
    })
    const mixed = makeSummary({
      sessionId: 'mixed',
      name: 'Catalog',
      state: 'waiting',
      asks: [
        ask({ id: 't-mid', kind: 'task', title: 'Old mid task', options: [], rec: null, at: 700 }),
        ask({ id: 'q-design', kind: 'question', title: 'Design choice?', isDesignChoice: true, at: 600 }),
        ask({ id: 'q-old', kind: 'question', title: 'Older quick Q?', at: 200 }),
        ask({ id: 'q-new', kind: 'question', title: 'Newest quick Q?', at: 500 }),
      ],
      findings: [
        { id: 'opp-old', kind: 'opportunity', title: 'Tidy log', detail: null, path: null, at: 800 },
        { id: 'iss-old', kind: 'issue', title: 'Older bug', detail: null, path: null, at: 200 },
        { id: 'iss-new', kind: 'issue', title: 'Newer bug', detail: null, path: null, at: 400 },
      ],
    })
    const olderQuestionOnly = makeSummary({
      sessionId: 'q-older',
      name: 'Priority',
      state: 'waiting',
      asks: [ask({ id: 'q-prio', kind: 'question', title: 'Approve PR?', at: 300 })],
    })
    const urgentOlder = makeSummary({
      sessionId: 'u1',
      name: 'Runner A',
      state: 'waiting',
      asks: [ask({ id: 'stop-old', kind: 'stop', title: 'Stopped earlier', options: [], rec: null, at: 150 })],
    })
    const urgentNewer = makeSummary({
      sessionId: 'u2',
      name: 'Runner B',
      state: 'waiting',
      asks: [ask({ id: 'perm-new', kind: 'permission', title: 'Allow write?', options: [], rec: null, at: 950 })],
    })
    const urgentUnknown = makeSummary({
      sessionId: 'u3',
      name: 'Runner C',
      state: 'waiting',
      asks: [ask({ id: 'perm-unknown', kind: 'permission', title: 'Allow test?', options: [], rec: null, at: 0 })],
    })

    const view = buildScopedView({
      summaries: [taskOnly, mixed, olderQuestionOnly, urgentOlder, urgentNewer, urgentUnknown],
      scope: { kind: 'all' },
    })

    expect(groupScopedAsks(view.asks, { kind: 'all' }).map(g => [g.title, g.rows.map(r => r.ask.id)])).toEqual([
      ['Needs you now', ['perm-unknown', 'perm-new', 'stop-old']],
      ['Catalog', ['q-new', 'q-old', 'q-design', 't-mid']],
      ['Priority', ['q-prio']],
      ['Preview', ['t-new', 't-old']],
    ])

    expect(
      groupScopedFindings(view.findings, { kind: 'all' }).map(g => [g.title, g.rows.map(r => r.finding.id)]),
    ).toEqual([
      ['Catalog', ['iss-new', 'iss-old', 'opp-old']],
      ['Preview', ['opp-new']],
    ])
  })

  test('a permission’s title says what it is for and who asks, so its row leaves out the goal and the agent, which a question dialog’s row keeps', () => {
    const dialog = {
      ...ask({ id: 'dialog:permission:EnterWorktree', kind: 'permission' }),
      title: 'Allow EnterWorktree?',
    }
    const summaries = [
      makeSummary({
        sessionId: 'a',
        goal: 'Ship API',
        agent: 'Claude',
        asks: [dialog, ask({ id: 'i1' }), ask({ id: 'q1', kind: 'dialog' })],
      }),
      makeSummary({ sessionId: 'b', agent: 'Codex', asks: [ask({ id: 'i2' })] }),
    ]
    const { asks } = buildScopedView({ summaries, scope: { kind: 'all' } })
    const rowOf = (id: string) => asks.find(row => row.ask.id === id)
    expect(rowOf(dialog.id)).toMatchObject({
      ask: { title: 'Allow Claude to work in a separate copy of the project?' },
      goal: null,
      shownAgent: null,
    })
    expect(rowOf('i1')).toMatchObject({ goal: 'Ship API', shownAgent: 'Claude' })
    expect(rowOf('q1')).toMatchObject({ goal: 'Ship API', shownAgent: 'Claude' })
  })
})
