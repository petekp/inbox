import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { AGENT_NAMES, agentNameOfApp } from '../core/domain/client-features'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { groupScopedAsks, scopedRowSource } from '../core/view/scoped-groups'
import { buildScopedView, type ScopedView } from '../core/view/scoped-view'

const ask = (id: string, at: number): SummaryAsk => ({
  ...{ id, kind: 'question', title: `Ask ${id}?`, context: null, options: ['Yes', 'No'], rec: 'Yes' },
  ...{ recReason: null, isDesignChoice: false, desktopOnly: false, at, holdsUp: [], actions: ['Yes', 'No'] },
})

function session(id: string, agent: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    ...{ format: 1, sessionKey: sessionKeyOf('herdr', 'local', id), sessionId: id, provider: 'herdr' },
    ...{ client: 'herdr', host: 'local', name: id, project: '/repo/app', agent, role: 'standalone' },
    ...{ explicitParentKey: null, nativeParentKey: null, state: 'waiting', writtenAt: 1_000, pid: 1 },
    ...{ goal: null, head: null, isTurnRunning: false, isStopped: false, stopReason: null },
    ...{ counts: { needsYou: 1, findings: 0, prs: 0 }, asks: [ask(`q-${id}`, 100)], findings: [], prs: [] },
    ...{ delegates: [], unreachableSince: null, unreachableWhy: null },
    capabilities: { canFocus: false, remoteActions: [] },
    ...overrides,
  }
}

const labels = (view: ScopedView) => [...view.asks.map(r => r.shownAgent), ...view.status.nodes.map(n => n.shownAgent)]

describe('the agent label on pages of several sessions', () => {
  test('a session that ended counts toward no agent mix, so an all-Claude page names no agent', () => {
    const view = buildScopedView({
      summaries: [
        session('a', 'Claude'),
        session('b', 'Claude'),
        session('gone', 'Codex', { state: 'ended', asks: [] }),
      ],
      scope: { kind: 'all' },
    })
    expect(labels(view).length).toBeGreaterThan(0)
    expect(labels(view).every(label => label === null)).toBe(true)
  })

  test('an unread session’s placeholder agent counts as no agent', () => {
    const view = buildScopedView({
      summaries: [session('a', 'Claude'), session('unread', 'Agent', { asks: [] })],
      scope: { kind: 'all' },
    })
    expect(labels(view).every(label => label === null)).toBe(true)
  })

  test('a Fleet page counts the agents in its fleet, not in every session', () => {
    const coord = session('coord', 'Claude', { role: 'coordinator' })
    const child = session('child', 'Claude', { role: 'delegate', explicitParentKey: coord.sessionKey })
    const elsewhere = session('elsewhere', 'Codex')
    const summaries = [coord, child, elsewhere]

    const group = buildScopedView({ summaries, scope: { kind: 'fleet', rootKey: coord.sessionKey } })
    expect(group.asks.map(r => r.sessionName).sort()).toEqual(['child', 'coord'])
    expect(labels(group).every(label => label === null)).toBe(true)

    const all = buildScopedView({ summaries, scope: { kind: 'all' } })
    expect(all.asks.map(r => [r.sessionName, r.shownAgent]).sort()).toEqual([
      ['child', 'Claude'],
      ['coord', 'Claude'],
      ['elsewhere', 'Codex'],
    ])
  })

  test('a closed row under its coordinator’s heading names its agent beside the delegate’s name', () => {
    const coord = session('Coordinator', 'Claude', { role: 'coordinator' })
    const child = session('Worker', 'Codex', { role: 'delegate', explicitParentKey: coord.sessionKey })
    const scope = { kind: 'all' } as const
    const view = buildScopedView({ summaries: [coord, child], scope })
    const [group] = groupScopedAsks(view.asks, scope)
    if (!group) throw new Error('no ask group')
    const source = (name: string) => {
      const row = group.rows.find(r => r.sessionName === name)
      if (!row) throw new Error(`no row for ${name}`)
      return scopedRowSource(row, group)
    }
    expect(source('Worker')).toBe('Worker · Codex')
    expect(source('Coordinator')).toBe('Claude')
  })

  test('a host’s reported app names its agent, and an app no host reports names none', () => {
    expect(Object.keys(AGENT_NAMES).map(app => agentNameOfApp(app))).toEqual(['Claude', 'Codex', 'omp', 'Antigravity'])
    expect(agentNameOfApp('zsh')).toBeNull()
    expect(agentNameOfApp(undefined)).toBeNull()
  })
})
