import { expect, test } from 'bun:test'
import { sessionKeyOf, type SessionKey, type SessionSummary } from '../../core/domain/session-tree'
import { REMOTE_ACTIONS, RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { sessionView } from '../../core/view/session-view'
import type { LastAction } from '../../types'
import { DISMISS_THERE, projectRowGroups, type AllowedAction } from '../bridge/row-view'
import { localCatalogId } from '../bridge/local-sessions'
import { registerScopedActions, resolveScopedAction } from '../bridge/scoped-targets'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { fixtureSession } from '../tools/fixture-state'
import { SCOPE_ALL_ID } from '../view-limits'

const PAGE = 'https://github.com/acme/app/pull/7'
const binding = {
  ...{ source: 'demo' as const, socket: '/fixture/core.sock', appHome: '/fixture/app' },
  ...{ session: 'fixture', terminal: 't1' },
}

const READY: SessionSummary = {
  ...{ format: 1, sessionKey: sessionKeyOf('herdr', 'local', 's1'), sessionId: 's1', provider: 'herdr' },
  ...{ client: 'claude-code', host: 'local', name: 's1', project: '/repo', agent: 'Claude', role: 'standalone' },
  ...{ explicitParentKey: null, nativeParentKey: null, state: 'waiting', writtenAt: 1_000, pid: null, goal: null },
  ...{ head: null, isTurnRunning: false, isStopped: false, stopReason: null, findings: [], prs: [], delegates: [] },
  ...{ counts: { needsYou: 1, findings: 0, prs: 0 }, unreachableSince: null, unreachableWhy: null },
  capabilities: { canFocus: false, remoteActions: [...REMOTE_ACTIONS] },
  asks: [
    {
      ...{ id: 'pr:acme/app#7', kind: 'pr', title: 'Merge “Name the release”?', context: '#7 · Ready to merge' },
      ...{ options: [], rec: null, recReason: null, isDesignChoice: false, desktopOnly: false, holdsUp: [] },
      ...{ actions: [], at: 1_000, rowVersion: 'v1' },
      pr: {
        ...{ refs: ['acme/app#7'], url: PAGE, headSha: 'abc123' },
        moves: [{ press: { action: 'pr-merge', ref: 'acme/app#7' }, label: 'Merge', emphasis: 'primary', hotkey: 'm' }],
      },
    },
  ],
}

test("a PR's row in Asks holds its comments, opens its page on this device, and sends the rest to the agent", () => {
  const s = fixtureSession(1_000_000)
  const view = sessionView(s, 1_000_000, 1000)
  const allowed = new Map<string, AllowedAction>()
  const rows = projectRowGroups(binding, view, new Map(), allowed, RESUMING_REMOTE_ACTIONS, 1_000_000)
    .askGroups.flatMap(g => g.rows)
    .filter(r => r.id.startsWith('pr:'))
  const [row] = rows
  if (!row) throw new Error('the sample has no row for a PR')
  const pr = Object.values(s.prViews.views).find(x => `pr:${x.ref}` === row.id)
  if (!pr) throw new Error(`no view of ${row.id}`)
  const pressed = row.shownActions.map(a => ({ label: a.label, command: a.command, ...allowed.get(a.key) }))

  expect(row.comments.map(c => c.id)).toEqual([`${pr.ref} thread DT2`])
  expect(pressed.find(a => a.label === 'Open PR')).toMatchObject({
    command: 'local',
    localEffects: [{ kind: 'open', target: pr.url }],
  })
  expect(pressed.filter(a => a.command === 'press').map(a => a.disabled)).not.toContain(true)
})

test("a comment's own press shows under the row beside a press on the row that sent every comment", () => {
  const s = fixtureSession(1_000_000)
  const pr = Object.values(s.prViews.views).find(x => x.threads.some(t => t.id === 'DT2'))
  if (!pr) throw new Error('the sample has no PR with comment DT2')
  const id = `${pr.ref} thread DT2`
  const press = { at: 999_000, turnsStarted: s.presence.turnsStarted, delivery: { state: 'arrived' } } as const
  const address = { ...press, kind: 'handoff', action: 'thread-address', text: 'Address', isWithPr: true } as const
  const discuss = { ...press, kind: 'talk', action: 'thread-discuss', text: 'Discuss' } as const
  const underRow = (last: LastAction) => {
    const view = sessionView({ ...s, lastActions: { ...s.lastActions, [id]: last } }, 1_000_000, 1000)
    const groups = projectRowGroups(binding, view, new Map(), new Map(), REMOTE_ACTIONS, 1_000_000).askGroups

    return groups.flatMap(g => g.rows.flatMap(r => r.comments)).find(c => c.id === id)?.feedback
  }
  const alone = underRow(discuss)

  expect(alone).toStartWith('Discuss')
  expect(underRow({ ...discuss, earlierPresses: [address] })).toBe(alone)
  expect(underRow({ ...address, at: 999_500, earlierPresses: [discuss] })).toBe(alone)
  expect(underRow(address)).toBe('')
})

test('Merge in All sessions names the commit it was drawn for, and Open PR opens there', () => {
  const { view, actions } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [READY], now: 2_000 })
  registerScopedActions(actions)
  const buttons = view.asks.flatMap(a => a.actions)
  const targetOf = (label: string) => resolveScopedAction(buttons.find(b => b.label === label)?.key ?? '', SCOPE_ALL_ID)

  expect(targetOf('Merge')?.checks).toEqual([{ kind: 'pr-head-sha', ref: 'acme/app#7', sha: 'abc123' }])
  expect(targetOf('Open PR')?.localEffects).toMatchObject([{ kind: 'open', target: PAGE }])
})

test('Dismiss in All sessions says where to press it when its session runs an older Inbox', () => {
  const dismissIn = (remoteActions: readonly string[], idOfSessionKey: (key: SessionKey) => string) => {
    const summary = { ...READY, capabilities: { canFocus: false, remoteActions } }
    const { view } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [summary], now: 2_000, idOfSessionKey })
    const { disabled, reason } = view.asks.flatMap(a => a.actions).find(b => b.label === 'Dismiss') ?? {}
    return { disabled, reason }
  }

  expect(dismissIn(RESUMING_REMOTE_ACTIONS, () => 'in-herdr')).toEqual({ disabled: false, reason: '' })
  expect(dismissIn(REMOTE_ACTIONS, () => 'in-herdr')).toEqual({ disabled: true, reason: DISMISS_THERE })
  expect(dismissIn(REMOTE_ACTIONS, localCatalogId)).toEqual({ disabled: false, reason: '' })
})
