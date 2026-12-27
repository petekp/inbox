import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createInbox } from '../src/host'
import { permissionOf } from '../src/tool-calls'
import { call, deps, endWorld, makeCtx, pi, prompt, record, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('permissionOf handles missing/partial tool inputs and file_path aliases without broken labels', () => {
  expect(permissionOf('bash', {})).toBe('bash')
  expect(permissionOf('edit', {})).toBe('edit')
  expect(permissionOf('write', {})).toBe('write')
  expect(permissionOf('read', {})).toBe('read')
  expect(permissionOf('grep', {})).toBe('grep')
  expect(permissionOf('glob', { path: 'src/app.ts' })).toBe('glob')
  expect(permissionOf('edit', { file_path: 'src/main.ts' })).toBe('edit main.ts')
  expect(permissionOf('grep', { pattern: 'TODO', file_path: 'src/main.ts' })).toBe('search main.ts for TODO')
})

test('switching away from a running turn and shutting down clear openDialogs cleanly', async () => {
  createInbox(pi(), { ...deps(), herdrTarget: { kind: 'pane', pane: 'p1' } })
  const lastHerdrArgs = () => w.execCalls.filter(c => c.command === 'herdr').at(-1)?.args ?? []

  await call('session_start', { type: 'session_start' })
  await prompt('Run checks')
  await call('agent_start', { type: 'agent_start' })
  await call('tool_approval_requested', { type: 'tool_approval_requested', toolCallId: 'b1', toolName: 'bash' })
  await settle()
  expect(lastHerdrArgs()).toContain('inbox=Allow bash?')

  await call('session_switch', { type: 'session_switch', reason: 'new' }, makeCtx('s2'))
  await settle()
  await call('session_switch', { type: 'session_switch', reason: 'resume' }, makeCtx('s1'))
  await settle()
  expect(lastHerdrArgs()).not.toContain('inbox=Allow bash?')
  expect(lastHerdrArgs()).toContain('--clear-token')

  await call('tool_approval_requested', { type: 'tool_approval_requested', toolCallId: 'b2', toolName: 'edit' })
  await settle()
  expect(lastHerdrArgs()).toContain('inbox=Allow edit?')
  await call('session_shutdown', { type: 'session_shutdown' }, makeCtx('s1'))
  await call('session_start', { type: 'session_start' }, makeCtx('s1'))
  await settle()
  expect(lastHerdrArgs()).not.toContain('inbox=Allow edit?')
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
