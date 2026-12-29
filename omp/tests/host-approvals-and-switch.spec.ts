import { afterEach, beforeEach, expect, test } from 'bun:test'

import { reportedTokens } from '../../tests/session-script'
import { createInbox } from '../src/host'
import { call, deps, endWorld, makeCtx, pi, prompt, record, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('switching away from a running turn and shutting down clear openDialogs cleanly', async () => {
  const inbox = createInbox(pi(), { ...deps(), herdrTarget: { kind: 'pane', pane: 'p1' } })
  const dialog = async () => (await inbox.screen(makeCtx('s1'))).openDialog
  const sidebar = () => {
    const report = w.execCalls.findLast(c => c.command === 'herdr' && c.args[1] === 'report-metadata')
    if (!report) throw new Error('Missing the pane report')
    return reportedTokens(report.args).inbox
  }

  await call('session_start', { type: 'session_start' })
  await prompt('Run checks')
  await call('agent_start', { type: 'agent_start' })
  await call('tool_approval_requested', { type: 'tool_approval_requested', toolCallId: 'b1', toolName: 'bash' })
  await settle()
  expect(await dialog()).toBe('permission')
  expect(sidebar()).toBe('Allow: run a command?')

  await call('session_switch', { type: 'session_switch', reason: 'new' }, makeCtx('s2'))
  await settle()
  await call('session_switch', { type: 'session_switch', reason: 'resume' }, makeCtx('s1'))
  await settle()
  expect(await dialog()).toBe(null)
  expect(sidebar()).toBeNull()

  await call('tool_approval_requested', { type: 'tool_approval_requested', toolCallId: 'b2', toolName: 'edit' })
  await settle()
  expect(await dialog()).toBe('permission')
  expect(sidebar()).toBe('Allow: edit files?')
  await call('session_shutdown', { type: 'session_shutdown' }, makeCtx('s1'))
  await call('session_start', { type: 'session_start' }, makeCtx('s1'))
  await settle()
  expect(await dialog()).toBe(null)
  expect(sidebar()).toBeNull()
})

test('a record stays with its starting session when omp retargets the same manager', async () => {
  createInbox(pi(), deps())
  const ctx = makeCtx() as { sessionManager: { getSessionId: () => string } }
  let id = 's1'
  ctx.sessionManager.getSessionId = () => id
  const pending = record({ kind: 'task', ask: 'Read the build output' }, ctx)
  id = 's2'
  await pending
  await settle()
  expect(state('s1').ledger.items.map((item: { ask: string }) => item.ask)).toEqual(['Read the build output'])
  expect(() => state('s2')).toThrow()
})
