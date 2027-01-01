import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { sessionSummaryOf } from '../core/remote/summary'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { groupScopedAsks, groupScopedFindings } from '../core/view/scoped-groups'
import {
  buildScopedView,
  isQuietStatusNode,
  partitionStatusNodes,
  scopedNodeTitle,
  scopedRowKey,
  scopedRowOrigin,
  type ScopedAskRow,
  type ScopedFindingRow,
  type ScopedPrRow,
  type ScopedStatusNode,
  type ScopedView,
} from '../core/view/scoped-view'
import type { ScopeChip } from '../core/view/scope-chips'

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
  const host = overrides.host ?? 'host-a'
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

describe('scoped-view', () => {
  test('maintains unique row keys across sessions, never marks multi-session Status seen, and attaches inline asks', () => {
    const coord = makeSummary({
      sessionId: 'coord',
      name: 'Release fleet',
      role: 'coordinator',
      state: 'waiting',
      asks: [ask({ id: 'q1', title: 'Approve deploy?', at: 200 })],
    })
    const child = makeSummary({
      sessionId: 'worker',
      name: 'Auth worker',
      explicitParentKey: coord.sessionKey,
      role: 'delegate',
      state: 'waiting',
      asks: [ask({ id: 'q1', title: 'Rotate token?', at: 100 })],
    })

    const multi: ScopedView = buildScopedView({ summaries: [coord, child], scope: { kind: 'all' }, mode: 'desktop' })
    const _ask: ScopedAskRow | undefined = multi.asks[0]
    const _chip: ScopeChip | undefined = multi.chips[0]
    const _node: ScopedStatusNode | undefined = multi.status.nodes[0]
    const _finding: ScopedFindingRow | undefined = multi.findings[0]
    const _pr: ScopedPrRow | undefined = multi.prs[0]
    expect(
      _ask?.ask.id === undefined ||
        _chip !== undefined ||
        _node !== undefined ||
        _finding === undefined ||
        _pr === undefined,
    ).toBe(true)
    expect(multi.isMultiSession).toBe(true)
    expect(multi.marksChildStatusSeen).toBe(false)
    expect(multi.asks.map(r => r.key)).toEqual([
      scopedRowKey(child.sessionKey, 'q1'),
      scopedRowKey(coord.sessionKey, 'q1'),
    ])
    expect(multi.status.nodes).toHaveLength(1)
    expect(multi.status.nodes[0]?.asks).toHaveLength(1)
    expect(multi.status.nodes[0]?.children[0]?.asks[0]?.key).toBe(scopedRowKey(child.sessionKey, 'q1'))
    expect(multi.chips.map(c => c.id)).toEqual(['all', `fleet:${coord.sessionKey}`])

    const single = buildScopedView({
      summaries: [coord, child],
      scope: { kind: 'session', sessionKey: coord.sessionKey },
      focusedSessionKey: coord.sessionKey,
    })
    expect(single.isMultiSession).toBe(false)
    expect(single.marksChildStatusSeen).toBe(true)
    expect(single.elsewhereAsks).toBe(1)
  })

  test('consolidates degraded hosts, forbids false empty states, deduplicates PRs by branch owner, and orders Mobile asks', () => {
    const hostA1 = makeSummary({
      sessionId: 'a1',
      host: 'host-a',
      state: 'waiting',
      asks: [
        ask({ id: 'q3', kind: 'question', isDesignChoice: true, at: 50 }),
        ask({ id: 'q1', kind: 'question', at: 150 }),
      ],
      prs: [
        {
          ref: 'acme/app#42',
          number: 42,
          title: 'Scoped inbox',
          status: 'Blocked',
          tone: 'error',
          isBranchOwner: false,
          updatedAt: 9_000,
          actions: [],
          headSha: 'abc',
        },
      ],
    })
    const hostA2 = makeSummary({
      sessionId: 'a2',
      host: 'host-a',
      state: 'stopped',
      isStopped: true,
      asks: [ask({ id: 'session', kind: 'stop', title: 'Stopped', options: [], at: 500 })],
      prs: [
        {
          ref: 'acme/app#42',
          number: 42,
          title: 'Scoped inbox',
          status: 'Blocked',
          tone: 'error',
          isBranchOwner: true,
          updatedAt: 5_000,
          actions: ['pr-conflicts'],
          headSha: 'abc',
        },
      ],
    })
    const off1 = makeSummary({
      sessionId: 'b1',
      host: 'host-b',
      provider: 'herdr',
      state: 'unreachable',
      unreachableSince: 1_000,
      unreachableWhy: 'SSH timed out',
    })
    const off2 = makeSummary({
      sessionId: 'b2',
      host: 'host-b',
      provider: 'herdr',
      state: 'unreachable',
      unreachableSince: 800,
      unreachableWhy: 'SSH timed out',
    })

    const mobile = buildScopedView({
      summaries: [hostA1, hostA2, off1, off2],
      scope: { kind: 'all' },
      mode: 'mobile',
    })
    expect(mobile.degradedSources).toHaveLength(1)
    expect(mobile.degradedSources[0]).toMatchObject({
      provider: 'herdr',
      host: 'host-b',
      since: 800,
      affectedSessionKeys: [off1.sessionKey, off2.sessionKey],
    })
    expect(mobile.prs).toHaveLength(1)
    expect(mobile.prs[0]?.owningSessionKey).toBe(hostA2.sessionKey)
    expect(mobile.prs[0]?.alsoMentionedIn).toEqual([hostA1.sessionKey])
    expect(mobile.asks.map(a => a.ask.id)).toEqual(['session', 'q1', 'q3'])
    expect(mobile.asks.map(a => a.autoExpand)).toEqual([true, false, false])

    const emptyButDegraded = buildScopedView({
      summaries: [off1],
      scope: { kind: 'all' },
    })
    expect(emptyButDegraded.canSayNothingNeeded).toBe(false)

    const unread = makeSummary({ sessionId: 'c1', host: 'host-c', state: 'idle' })
    const ended = makeSummary({ sessionId: 'c2', host: 'host-c', state: 'ended' })
    const notReadYet = buildScopedView({
      summaries: [unread, ended],
      scope: { kind: 'all' },
      unreadSessionKeys: [unread.sessionKey, ended.sessionKey],
    })
    expect(notReadYet.unreadSessions).toBe(1)
    expect(notReadYet.canSayNothingNeeded).toBe(false)
    expect(notReadYet.status.nodes.map(n => [n.isUnread, isQuietStatusNode(n)])).toEqual([[true, false]])
    expect(buildScopedView({ summaries: [unread, ended], scope: { kind: 'all' } }).canSayNothingNeeded).toBe(true)
  })

  test('scoped view preserves real orphan provenance, includes openDialog & heldWorkOf, aligns PR mentions, and respects provider degradation', () => {
    const now = 20_000
    const coordKey = sessionKeyOf('herdr', 'host-a', 'c1')
    const deadParentKey = sessionKeyOf('herdr', 'host-a', 'p-dead')
    const liveChild: SessionSummary = {
      ...makeSummary({ sessionId: 'd1', name: 'Worker' }),
      sessionKey: sessionKeyOf('herdr', 'host-a', 'd1'),
      role: 'delegate',
      explicitParentKey: coordKey,
    }
    const deadParent: SessionSummary = {
      ...makeSummary({ sessionId: 'p-dead', name: 'Closed Coord' }),
      sessionKey: deadParentKey,
      role: 'coordinator',
      state: 'ended',
      asks: [ask({ id: 'stale-ask', kind: 'question', at: now })],
    }
    const orphanChild: SessionSummary = {
      ...makeSummary({ sessionId: 'orphan', name: 'Orphan Worker' }),
      sessionKey: sessionKeyOf('herdr', 'host-a', 'orphan'),
      role: 'delegate',
      explicitParentKey: deadParentKey,
    }
    const coord = {
      ...makeSummary({ sessionId: 'c1', name: 'Coord' }),
      sessionKey: coordKey,
      role: 'coordinator' as const,
      prs: [
        {
          ref: 'org/repo#9',
          number: 9,
          title: 'PR 9',
          status: 'ok',
          tone: 'notice' as const,
          isBranchOwner: true,
          updatedAt: now,
          actions: [],
          headSha: null,
        },
      ],
    }
    const sameNameSibling: SessionSummary = {
      ...makeSummary({ sessionId: 'd2', name: 'Coord' }),
      sessionKey: sessionKeyOf('herdr', 'host-a', 'd2'),
      prs: [
        {
          ref: 'org/repo#9',
          number: 9,
          title: 'PR 9',
          status: 'ok',
          tone: 'notice' as const,
          isBranchOwner: false,
          updatedAt: now - 10,
          actions: [],
          headSha: null,
        },
      ],
    }

    // Live delegate in session scope must NOT manufacture orphanedUnder: 'missing'.
    const liveChildView = buildScopedView({
      summaries: [coord, liveChild],
      scope: { kind: 'session', sessionKey: liveChild.sessionKey },
    })
    expect(liveChildView.status.nodes[0]?.orphanedUnder).toBeNull()

    // Truly orphaned child in session scope preserves real parent name + reason ('ended').
    const orphanView = buildScopedView({
      summaries: [deadParent, orphanChild],
      scope: { kind: 'session', sessionKey: orphanChild.sessionKey },
    })
    expect(orphanView.status.nodes[0]?.orphanedUnder).toEqual({
      key: deadParentKey,
      name: 'Closed Coord',
      reason: 'ended',
    })

    // Dead parent in all scope does not show ended roots in Status or inflate Follow chip counts.
    const endedFollowView = buildScopedView({
      summaries: [deadParent],
      scope: { kind: 'all' },
      focusedSessionKey: deadParentKey,
    })
    expect(endedFollowView.status.nodes).toEqual([])
    expect(endedFollowView.chips.find(c => c.id.startsWith('session:'))?.sessions).toBe(0)

    // Same-name sibling retains its entry in alsoMentionedIn/alsoMentionedNames.
    const prView = buildScopedView({ summaries: [coord, sameNameSibling], scope: { kind: 'all' } })
    expect(prView.prs[0]?.alsoMentionedIn).toEqual([sameNameSibling.sessionKey])
    expect(prView.prs[0]?.alsoMentionedNames).toEqual(['Coord'])

    // Session scope stays honest (canSayNothingNeeded = false) when its provider failed with empty keys.
    const degradedSession = buildScopedView({
      summaries: [],
      scope: { kind: 'session', sessionKey: 'remote:host-x:s9' },
      degradedSources: [
        {
          provider: 'remote',
          host: 'host-x',
          cause: 'unreachable',
          why: 'timeout',
          since: now,
          affectedSessionKeys: [],
        },
      ],
    })
    expect(degradedSession.canSayNothingNeeded).toBe(false)

    // sessionSummaryOf synthesizes openDialog permissions & skips raw milestone IDs in holdsUp.
    const base = emptySession()
    const s = {
      ...base,
      ledger: {
        ...base.ledger,
        overview: {
          head: null,
          subjects: [],
          children: [],
          askSubjects: { i1: ['m1'] },
          prSubjects: {},
          nextId: 1,
          nextChildId: 1,
          goal: {
            text: 'Launch',
            setAt: now,
            metAt: null,
            was: null,
            isAwaitingMilestones: false,
            source: 'inferred' as const,
          },
          removedGoals: [],
          goalRemoved: null,
          milestones: [
            {
              id: 'm1',
              name: 'Ship API',
              text: '',
              was: null,
              status: 'working' as const,
              at: now,
              closedAt: null,
              changedAt: now,
              reason: null,
            },
          ],
          nextMilestoneId: 2,
          serves: {},
          goalRefused: null,
          lastLookAt: null,
          missedInLastLook: {},
          look: null,
          lastCallReadAt: null,
          changedAt: now,
          quietCalls: 0,
        },
        items: [
          {
            id: 'i1',
            kind: 'question' as const,
            label: '1',
            ask: 'Proceed?',
            options: ['Yes'],
            rec: 'Yes',
            helps: [],
            turn: 1,
            at: now,
            from: 'record' as const,
          },
        ],
      },
    }
    const v = sessionView(s, now, 5_000, NO_HOLDS)
    s.presence.lastReplyAt = now - 600_000
    const sum = sessionSummaryOf({
      sessionKey: 'herdr:local:s1',
      sessionId: 's1',
      provider: 'herdr',
      client: 'claude-code',
      host: 'local',
      name: 'API',
      project: '/repo',
      agent: 'Claude',
      writtenAt: now,
      session: s,
      view: v,
      openDialog: { kind: 'permission', text: 'Claude to run the tests', command: 'bun test' },
      remoteActions: ['resume'],
    })
    expect(sum.asks.map(a => a.kind)).toEqual(['permission', 'question'])
    expect(sum.asks[0]).toMatchObject({ title: 'Allow Claude to run the tests?', command: 'bun test' })
    expect(sum.asks[0]?.at).toBe(0)
    expect(sum.asks[0]?.context).toBe("Answer in Claude's dialog.")
    expect(sum.asks[1]?.holdsUp).toEqual(['Ship API'])
  })

  test('computes 3-level ancestor lineage and rolls up nested coordinator asks cleanly', () => {
    const meta = makeSummary({
      sessionId: 'meta',
      name: 'Meta',
      role: 'coordinator',
      state: 'running',
      writtenAt: 3_000,
    })
    const domainA = makeSummary({
      sessionId: 'dom-a',
      name: 'Inbox',
      role: 'coordinator',
      explicitParentKey: meta.sessionKey,
      state: 'idle',
      writtenAt: 2_000,
    })
    const domainB = makeSummary({
      sessionId: 'dom-b',
      name: 'Release',
      role: 'coordinator',
      explicitParentKey: meta.sessionKey,
      state: 'running',
      writtenAt: 2_500,
    })
    const worker = makeSummary({
      sessionId: 'wrk-1',
      name: 'Tree UI',
      role: 'delegate',
      explicitParentKey: domainA.sessionKey,
      state: 'waiting',
      asks: [ask({ id: 'q-tree', title: 'Ship tree?', at: 100 })],
      findings: [{ id: 'f-tree', kind: 'issue', title: 'Tree rail issue', detail: null, path: null, at: 150 }],
    })
    const other = makeSummary({
      sessionId: 'solo-1',
      name: 'Solo',
      state: 'waiting',
      asks: [ask({ id: 'q-solo', title: 'Solo ask?', at: 200 })],
    })

    const fleet = buildScopedView({
      summaries: [worker, domainB, domainA, meta, other],
      scope: { kind: 'fleet', rootKey: meta.sessionKey },
      mode: 'desktop',
    })
    expect(fleet.chips.map(c => [c.id, c.asks, c.sessions])).toEqual([
      ['all', 2, 5],
      [`fleet:${meta.sessionKey}`, 1, 4],
    ])
    expect(fleet.elsewhereAsks).toBe(1)
    expect(fleet.asks[0]?.lineage).toEqual(['Meta', 'Inbox'])
    expect(fleet.asks[0]?.parentName).toBe('Inbox')
    expect(fleet.findings[0]?.lineage).toEqual(['Meta', 'Inbox'])
    expect(fleet.status.nodes).toHaveLength(1)
    expect(fleet.status.nodes[0]?.children.map(c => [c.sessionName, c.depth])).toEqual([
      ['Release', 1],
      ['Inbox', 1],
    ])
    expect(fleet.status.nodes[0]?.children[1]?.children[0]?.asks[0]?.lineage).toEqual(['Meta', 'Inbox'])
  })

  test('groups asks by urgency + domain, partitions quiet Status nodes, names agents only on a page of several, and omits the local host', () => {
    expect(scopedRowOrigin('local', null)).toBeNull()
    expect(scopedRowOrigin('dev-box.local', null, 'dev-box.local')).toBeNull()
    expect(scopedRowOrigin('remote-box', null, 'dev-box.local')).toBe('remote-box')
    expect(scopedRowOrigin('local', 'Claude')).toBe('Claude')
    expect(scopedRowOrigin('macbook', 'Codex')).toBe('Codex · macbook')

    const localCoord: SessionSummary = {
      ...makeSummary({ sessionId: 'c1', name: '✳ Vignette coordinator session', state: 'running', goal: 'Ship 0.3' }),
      sessionKey: sessionKeyOf('herdr', 'local', 'c1'),
      role: 'coordinator',
      agent: 'Claude',
      host: 'local',
    }
    const quietIdle: SessionSummary = {
      ...makeSummary({ sessionId: 's-idle', name: 'Quiet repo', state: 'idle' }),
      sessionKey: sessionKeyOf('herdr', 'local', 's-idle'),
    }
    const endedGhost: SessionSummary = {
      ...makeSummary({ sessionId: 's-ended', name: 'Old Ghost', state: 'ended' }),
      sessionKey: sessionKeyOf('herdr', 'local', 's-ended'),
    }
    const remoteStop: SessionSummary = {
      ...makeSummary({
        sessionId: 's-remote',
        name: 'Arc',
        state: 'waiting',
        agent: 'Codex',
        host: 'mini',
        asks: [ask({ id: 'stop-1', kind: 'stop', title: 'Permission needed', at: 500 })],
      }),
      sessionKey: sessionKeyOf('herdr', 'mini', 's-remote'),
    }
    const arcQuestion: SessionSummary = {
      ...remoteStop,
      asks: [
        ask({ id: 'stop-1', kind: 'stop', title: 'Permission needed', at: 500 }),
        ask({ id: 'q-arc', kind: 'question', title: 'Arc design choice?', at: 400 }),
      ],
      findings: [{ id: 'f-arc', kind: 'issue', title: 'Arc bug', detail: null, path: null, at: 300 }],
    }
    const vignetteAsk: SessionSummary = {
      ...localCoord,
      state: 'waiting',
      asks: [ask({ id: 'q-vig', kind: 'question', title: 'Ship layout?', at: 600 })],
      findings: [{ id: 'f-vig', kind: 'opportunity', title: 'Clean header', detail: null, path: null, at: 350 }],
    }

    const allView = buildScopedView({
      summaries: [vignetteAsk, quietIdle, endedGhost, arcQuestion],
      scope: { kind: 'all' },
      mode: 'desktop',
    })
    expect(allView.status.nodes.map(n => n.sessionKey)).not.toContain(endedGhost.sessionKey)
    expect(scopedNodeTitle(allView.status.nodes[0]!, { kind: 'all' })).toBe('Vignette (Claude)')
    expect([...allView.asks, ...allView.findings].map(r => [r.key, r.shownAgent])).toEqual([
      [scopedRowKey(arcQuestion.sessionKey, 'q-arc'), 'Codex'],
      [scopedRowKey(arcQuestion.sessionKey, 'stop-1'), 'Codex'],
      [scopedRowKey(vignetteAsk.sessionKey, 'q-vig'), 'Claude'],
      [scopedRowKey(vignetteAsk.sessionKey, 'f-vig'), 'Claude'],
      [scopedRowKey(arcQuestion.sessionKey, 'f-arc'), 'Codex'],
    ])
    const codexOnly = buildScopedView({ summaries: [arcQuestion], scope: { kind: 'all' }, mode: 'desktop' })
    expect([...codexOnly.asks, ...codexOnly.findings].map(r => r.shownAgent)).toEqual([null, null, null])
    expect(scopedNodeTitle(codexOnly.status.nodes[0]!, { kind: 'all' })).toBe('Arc (mini)')
    expect(
      scopedNodeTitle(
        allView.status.nodes.find(n => n.host === 'mini')!,
        { kind: 'all' },
      ),
    ).toBe('Arc (Codex · mini)')

    const { active, quiet } = partitionStatusNodes(allView.status.nodes)
    expect(active.every(n => !isQuietStatusNode(n))).toBe(true)
    expect(quiet.map(n => n.sessionKey)).toEqual([quietIdle.sessionKey])

    const askGroups = groupScopedAsks(allView.asks, { kind: 'all' })
    expect(askGroups.map(g => [g.title, g.urgent, g.rows.map(r => r.ask.id)])).toEqual([
      ['Needs you now', true, ['stop-1']],
      ['Vignette', false, ['q-vig']],
      ['Arc', false, ['q-arc']],
    ])

    const findingGroups = groupScopedFindings(allView.findings, { kind: 'all' })
    expect(findingGroups.map(g => [g.title, g.rows.map(r => r.finding.id)])).toEqual([
      ['Arc', ['f-arc']],
      ['Vignette', ['f-vig']],
    ])
  })
})
