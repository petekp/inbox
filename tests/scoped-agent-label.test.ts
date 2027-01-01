import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { AGENT_NAMES, agentNameOfApp } from '../core/domain/client-features'
import { sessionKeyOf, type SessionSummary, type SummaryAsk } from '../core/domain/session-tree'
import { fromLineRoom } from '../core/view/from-line-room'
import { DOT } from '../core/view/rows'
import { FROM_NOWHERE, fromParts, rowFrom } from '../core/view/scoped-from'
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

function expectHiddenAgents(view: ScopedView, asking: string[], sessions = asking) {
  expect(view.asks.map(r => [r.sessionName, r.shownAgent]).sort()).toEqual(asking.map(name => [name, null]))
  expect(view.status.nodes.map(n => [n.sessionKey, n.shownAgent]).sort()).toEqual(
    sessions.map(id => [sessionKeyOf('herdr', 'local', id), null]),
  )
}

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
    expectHiddenAgents(view, ['a', 'b'])
  })

  test('an unread session’s placeholder agent counts as no agent', () => {
    const view = buildScopedView({
      summaries: [session('a', 'Claude'), session('unread', 'Agent', { asks: [] })],
      scope: { kind: 'all' },
    })
    expectHiddenAgents(view, ['a'], ['a', 'unread'])
  })

  test('a Fleet page counts the agents in its fleet, not in every session', () => {
    const coord = session('coord', 'Claude', { role: 'coordinator' })
    const child = session('child', 'Claude', { role: 'delegate', explicitParentKey: coord.sessionKey })
    const elsewhere = session('elsewhere', 'Codex')
    const summaries = [coord, child, elsewhere]

    const group = buildScopedView({ summaries, scope: { kind: 'fleet', rootKey: coord.sessionKey } })
    expectHiddenAgents(group, ['child', 'coord'], ['coord'])

    const all = buildScopedView({ summaries, scope: { kind: 'all' } })
    expect(all.asks.map(r => [r.sessionName, r.shownAgent]).sort()).toEqual([
      ['child', 'Claude'],
      ['coord', 'Claude'],
      ['elsewhere', 'Codex'],
    ])
  })

  test('the line under an open row’s title ends with its session’s name, else the title of its Status, then the agent and machine that differ', () => {
    const head = { title: ' Design tool ', description: null }
    const named = session('✳ Design planner', 'Claude', { head })
    const titled = session('', 'Claude', {
      sessionId: 's-titled',
      sessionKey: sessionKeyOf('herdr', 'local', 's-titled'),
      head,
    })
    const onWeb = (id: string, head: SessionSummary['head']) =>
      session('Agent session', 'Claude', { sessionId: id, sessionKey: sessionKeyOf('herdr', 'local', id), head })
    const titledOnWeb = onWeb('s-web-titled', head)
    const namelessOnWeb = onWeb('s-web-nameless', null)
    const namesNothing = ['✳ Claude Code', 'Session', '2', '✳ Agent session'].map((name, i) =>
      session(name, 'Claude', { sessionId: `n${i}`, sessionKey: sessionKeyOf('herdr', 'local', `n${i}`), head }),
    )
    const untitled = session('✳ Worker session', 'Codex', { host: 'box' })
    const view = buildScopedView({
      summaries: [named, titled, titledOnWeb, namelessOnWeb, ...namesNothing, untitled],
      scope: { kind: 'all' },
    })
    const textOf = (
      s: SessionSummary,
      { localHost, lead = null }: { localHost?: string; lead?: string | null } = {},
    ) => {
      const row = view.asks.find(r => r.sessionKey === s.sessionKey)
      if (!row) throw new Error(`no row for ${s.name}`)
      return Object.values(fromParts(lead, rowFrom(row, { localHost }))).join('')
    }
    expect(textOf(named)).toBe(`Design planner${DOT}Claude`)
    expect(textOf(titled)).toBe(`Design tool${DOT}Claude`)
    expect(textOf(titledOnWeb)).toBe(`Design tool${DOT}Claude`)
    for (const s of namesNothing) expect(textOf(s)).toBe(`Design tool${DOT}Claude`)
    expect(textOf(namelessOnWeb)).toBe(`Agent session${DOT}Claude`)
    expect(textOf(untitled)).toBe(`Worker session${DOT}Codex${DOT}box`)
    expect(textOf(untitled, { localHost: 'box' })).toBe(`Worker session${DOT}Codex`)
    expect(textOf(named, { lead: 'Holds up Ship' })).toBe(`Holds up Ship${DOT}Design planner${DOT}Claude`)
    expect(textOf(named, { lead: 'Design planner' })).toBe(`Design planner${DOT}Claude`)
    expect(textOf(named, { lead: `petekp/Design planner${DOT}main` })).toBe(
      `petekp/Design planner${DOT}main${DOT}Claude`,
    )
    expect(Object.values(fromParts(null, FROM_NOWHERE)).join('')).toBe('')
  })

  test('a line says how little each long part keeps, and the room below which it leaves out a part', () => {
    const roomOf = (lead: string, name: string, scale?: number) =>
      fromLineRoom({ lead, name, agent: `${DOT}Claude`, machine: '' }, { scale })
    const short = roomOf('inbox', `${DOT}Genie`)
    expect(short).toMatchObject({ leadLeast: 0, nameLeast: 0 })
    const long = roomOf('Holds up the flick is decided', `${DOT}Genie lift for everyone`)
    expect(long.leadLeast).toBeGreaterThan(50)
    expect(long.nameLeast).toBeGreaterThan(long.leadLeast)
    const ESTIMATED_LEAD_PT = 160
    expect(long.nameNeeds).toBeGreaterThan(ESTIMATED_LEAD_PT + long.nameLeast)
    expect(long.firstNeeds).toBeLessThan(ESTIMATED_LEAD_PT)
    expect(roomOf('', 'Genie lift for everyone').firstNeeds).toBe(long.firstNeeds)
    expect(roomOf('Holds up the flick', `${DOT}Genie lift for everyone`, 2).nameNeeds).toBeGreaterThan(long.nameNeeds)
    expect(roomOf('', 'Genie lift for everyone').nameLeast).toBe(long.leadLeast)
    const GENIE_LIFT_PT = 54
    const justCut = roomOf('', 'Genie lift')
    expect(justCut.nameLeast).toBeGreaterThan(35)
    expect(justCut.nameLeast).toBeLessThan(GENIE_LIFT_PT)
    expect(justCut.nameNeeds).toBeLessThan(long.firstNeeds)
  })

  test('a long computer name keeps about six letters, and a line counts only that much of it', () => {
    const roomWith = (machine: string, lead = 'Holds up lens pinch') =>
      fromLineRoom({ lead, name: '', agent: `${DOT}Claude`, machine })
    const long = roomWith(`${DOT}Somebodys-MacBook-Pro-2`)
    const longer = roomWith(`${DOT}Somebodys-MacBook-Pro-2-in-the-office`)
    expect(long.originLeast).toBeGreaterThan(100)
    expect(longer).toEqual(long)
    expect(long.firstNeeds).toBe(long.leadLeast + long.originLeast)
    expect(roomWith(`${DOT}Somebodys-MacBook-Pro-2`, '').firstNeeds).toBe(long.originLeast)
    expect(roomWith(`${DOT}m4`).originLeast).toBe(0)
  })

  test('a host’s reported app names its agent, and an app no host reports names none', () => {
    expect(Object.keys(AGENT_NAMES).map(app => agentNameOfApp(app))).toEqual(['Claude', 'Codex', 'omp', 'Antigravity'])
    expect(agentNameOfApp('zsh')).toBeNull()
    expect(agentNameOfApp(undefined)).toBeNull()
  })
})
