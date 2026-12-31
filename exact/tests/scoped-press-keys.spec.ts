import { expect, test } from 'bun:test'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { registerScopedActions, resolveScopedAction } from '../bridge/scoped-targets'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { isSnapshot } from '../client-view'
import { SCOPE_ALL_ID } from '../view-limits'

const question = (title: string, rowVersion: string): SessionSummary => ({
  ...{ format: 1, sessionKey: sessionKeyOf('herdr', 'local', 's-deploy'), sessionId: 's-deploy', provider: 'herdr' },
  ...{ client: 'claude-code', host: 'local', name: 's-deploy', project: '/repo', agent: 'Claude', role: 'standalone' },
  ...{ explicitParentKey: null, nativeParentKey: null, state: 'waiting', writtenAt: 1_000, pid: null, goal: null },
  ...{ head: null, isTurnRunning: false, isStopped: false, stopReason: null, findings: [], prs: [], delegates: [] },
  ...{ counts: { needsYou: 1, findings: 0, prs: 0 }, unreachableSince: null, unreachableWhy: null },
  capabilities: { canFocus: false, remoteActions: ['answer'] },
  asks: [
    {
      ...{ id: 'q1', kind: 'question', title, context: null, options: ['Yes', 'No'], rec: null, recReason: null },
      ...{ isDesignChoice: false, desktopOnly: false, at: 1_000, holdsUp: [], actions: ['Yes', 'No'], rowVersion },
    },
  ],
})

const yesKey = (s: SessionSummary): string => {
  const { view, actions } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [s], now: 2_000 })
  registerScopedActions(actions)
  const key = isSnapshot(view) ? view.asks[0]?.actions.find(a => a.label === 'Yes')?.key : undefined
  if (!key) throw new Error('expected a Yes button')
  return key
}

test('a scoped press key names the row version it was drawn from, so a press on a row the agent since changed finds the old row', () => {
  const staging = yesKey(question('Deploy to staging?', 'v1'))
  const production = yesKey(question('Deploy to production?', 'v2'))

  expect(production).not.toBe(staging)
  expect(resolveScopedAction(staging, SCOPE_ALL_ID)?.rowVersion).toBe('v1')
  expect(resolveScopedAction(production, SCOPE_ALL_ID)?.rowVersion).toBe('v2')
})
