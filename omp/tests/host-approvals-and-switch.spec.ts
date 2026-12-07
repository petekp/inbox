import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createInbox } from '../src/host'
import { permissionOf } from '../src/tool-calls'
import { call, deps, endWorld, makeCtx, pi, prompt, settle, startWorld, w } from './host-harness'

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
  const appHome = join(w.dir, 'herdr-app')
  const target = { kind: 'terminal', terminal: 't1', appHome, hc: ['hc'], herdrApp: ['herdr-app'] } as const
  createInbox(pi(), { ...deps(), herdrTarget: target })
  const published = () => JSON.parse(readFileSync(join(appHome, 'inbox/sessions/s1.json'), 'utf8'))

  await call('session_start', { type: 'session_start' })
  await prompt('Run checks')
  await call('agent_start', { type: 'agent_start' })
  await call('tool_approval_requested', { type: 'tool_approval_requested', toolCallId: 'b1', toolName: 'bash' })
  await settle()
  expect(published()).toMatchObject({ openDialog: 'permission', openDialogText: 'bash' })

  await call('session_switch', { type: 'session_switch', reason: 'new' }, makeCtx('s2'))
  await settle()
  await call('session_switch', { type: 'session_switch', reason: 'resume' }, makeCtx('s1'))
  await settle()
  expect(published().openDialog).toBeUndefined()

  await call('tool_approval_requested', { type: 'tool_approval_requested', toolCallId: 'b2', toolName: 'edit' })
  await settle()
  expect(published()).toMatchObject({ openDialog: 'permission', openDialogText: 'edit' })
  await call('session_shutdown', { type: 'session_shutdown' }, makeCtx('s1'))
})
