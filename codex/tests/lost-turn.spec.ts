import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { lostTurn } from '../../core/domain/presence'
import { handleHook } from '../src/hook'
import type { HookInput } from '../src/hook-input'
import { makeServer } from '../src/server'
import { readState } from '../src/state'
import { THIS_MACHINE } from '../../node-host/pid'
import type { ActiveTurn } from '../../types'
import { fakeRunner, hookDeps, input, tempDir, turnRow } from './helpers'

const HERE = { pid: process.pid, startedAt: null, machine: THIS_MACHINE }
const ENDED = { pid: 2_147_483_000, startedAt: 1, machine: THIS_MACHINE }
const { machine: _machine, ...ENDED_UNNAMED } = ENDED

type Rows = Parameters<typeof turnRow>[]

async function chat(runner: NonNullable<ActiveTurn['runner']>) {
  const dir = tempDir()
  const path = join(dir, 'rollout.jsonl')
  let clock = 1_000_000
  const deps = { ...hookDeps(dir), now: () => clock, turnRunner: async () => runner }
  const saves = (rows: Rows) => writeFileSync(path, rows.map(row => turnRow(...row)).join('\n'))
  const hook = (event: string, fields: Partial<HookInput> = {}) =>
    handleHook(input(event, { cwd: '/repo', transcript_path: path, ...fields }), deps)
  const server = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => clock,
    exec: fakeRunner(() => ({ code: 0, stdout: '', stderr: '' })).exec,
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
  })
  const presence = async () => (await readState(dir, 's1')).presence
  const now = async () => {
    const p = await presence()
    return p.isTurnRunning ? 'running' : lostTurn(p) ? 'stopped' : 'idle'
  }
  const view = async () => {
    const params = { name: 'inbox_view', arguments: {}, _meta: { thread_id: 's1' } }
    await server({ jsonrpc: '2.0', id: 1, method: 'tools/call', params })
    return now()
  }
  const wait = (ms: number) => (clock += ms)

  await hook('SessionStart', { source: 'startup' })
  saves([['task_started', 't1']])
  await hook('UserPromptSubmit', { turn_id: 't1', prompt: 'Fix the parser' })

  return { hook, saves, view, now, presence, wait }
}

test('a turn whose Codex crashed reads as stopped when the chat resumes, at the last time a tool ran, until the next prompt', async () => {
  const c = await chat(ENDED)
  c.wait(120_000)
  await c.hook('PreToolUse', { turn_id: 't1', tool_name: 'Bash', tool_input: { command: 'npm test' } })
  await c.hook('SessionStart', { source: 'resume' })
  assert.equal(await c.now(), 'stopped')
  assert.equal((await c.presence()).activeTurn?.at, 1_120_000)
  assert.equal(await c.view(), 'stopped')

  c.saves([
    ['task_started', 't1'],
    ['task_started', 't2'],
  ])
  await c.hook('UserPromptSubmit', { turn_id: 't2', prompt: 'Continue' })
  assert.equal(await c.now(), 'running')
})

test('the tab finds a crashed turn before any hook runs, and keeps saying so on later views', async () => {
  const c = await chat(ENDED)
  assert.equal(await c.view(), 'stopped')
  assert.equal(await c.view(), 'stopped')

  c.saves([
    ['task_started', 't1'],
    ['task_started', 't2'],
  ])
  assert.equal(await c.view(), 'running')
})

test('Escape and a quit, which end the turn in the rollout, say nothing', async () => {
  const c = await chat(ENDED)
  c.saves([
    ['task_started', 't1'],
    ['turn_aborted', 't1'],
  ])
  assert.equal(await c.view(), 'idle')

  const resumed = await chat(ENDED)
  resumed.saves([
    ['task_started', 't1'],
    ['turn_aborted', 't1'],
  ])
  await resumed.hook('SessionStart', { source: 'resume' })
  assert.equal(await resumed.now(), 'idle')
})

test('a turn whose Codex still runs, a chat opened again beside it, and /clear say nothing', async () => {
  const c = await chat(HERE)
  assert.equal(await c.view(), 'running')
  await c.hook('SessionStart', { source: 'resume' })
  assert.equal(await c.now(), 'idle')

  const cleared = await chat(ENDED)
  await cleared.hook('SessionStart', { source: 'clear' })
  assert.equal(await cleared.now(), 'idle')
})

test('a turn whose Codex ran on another machine, or that names none, says nothing', async () => {
  for (const runner of [{ ...ENDED, machine: 'other-mac' }, ENDED_UNNAMED]) {
    const c = await chat(runner)
    assert.equal(await c.view(), 'running')
    await c.hook('SessionStart', { source: 'resume' })
    assert.equal(await c.now(), 'idle')
  }
})

test('a compaction in the middle of a turn leaves it running', async () => {
  const c = await chat(ENDED)
  await c.hook('SessionStart', { source: 'compact' })
  assert.equal(await c.now(), 'running')
})
