import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs, { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'

import type { SessionSummary } from '../../core/domain/session-tree'
import type { RowPress } from '../../core/domain/presses'
import { pressFileText } from '../../core/remote/herdr-press-write'
import { pressOutcomeMap } from '../../core/remote/session-summary'
import { NO_HOLDS } from '../../core/view/timing'
import { handleHook } from '../src/hook'
import { makeServer } from '../src/server'
import { followLocalPresses } from '../../node-host/local-presses'
import { CODEX_REMOTE_ACTIONS, summaryOnWrite } from '../src/summary'
import { removeEndedSummary } from '../../node-host/summary-publish'
import { readState, updateState } from '../src/state'
import { hookDeps, input, tempDir } from './helpers'

const quiet = () => undefined

const endedPid = (): number => {
  const pid = spawnSync(process.execPath, ['-e', '']).pid
  if (pid === undefined) throw new Error('the child process has no pid')
  return pid
}

function heldWatches(t: TestContext) {
  type OnChange = (event: 'rename' | 'change', file: string) => void
  const changed = new Map<string, OnChange>()
  const held = t.mock.method(fs, 'watch', (folder: string, _options: object, onChange: OnChange) => {
    changed.set(folder, onChange)
    return Object.assign(new EventEmitter(), { close: () => changed.delete(folder) })
  })
  syncBuiltinESMExports()
  t.after(() => {
    held.mock.restore()
    syncBuiltinESMExports()
  })
  return changed
}

const summaryAt = async (path: string): Promise<SessionSummary> =>
  JSON.parse(await readFile(path, 'utf8')) as SessionSummary

test('a Codex state write saves the session summary for its owner only, and a process with no pid only updates a summary that exists', async () => {
  const dir = tempDir()
  const stateHome = tempDir()
  const env = { XDG_STATE_HOME: stateHome }
  const folder = join(stateHome, 'inbox', 'summaries')
  const path = join(folder, 'codex-s1.json')
  await updateState(dir, 's1', s => ({ ...s, root: '/work/repo' }))
  const saved = await readState(dir, 's1')

  await summaryOnWrite(env, dir, () => 500, null, null, quiet)?.(saved)
  await assert.rejects(stat(path))

  await summaryOnWrite(env, dir, () => 1000, process.pid, null, quiet)?.(saved)
  const first = await summaryAt(path)
  assert.deepEqual(
    {
      client: first.client,
      sessionId: first.sessionId,
      agent: first.agent,
      name: first.name,
      project: first.project,
      pid: first.pid,
      writtenAt: first.writtenAt,
      isTurnRunning: first.isTurnRunning,
      capabilities: first.capabilities,
    },
    {
      client: 'codex',
      sessionId: 's1',
      agent: 'Codex',
      name: 'repo',
      project: '/work/repo',
      pid: process.pid,
      writtenAt: 1000,
      isTurnRunning: false,
      capabilities: { canFocus: false, remoteActions: CODEX_REMOTE_ACTIONS },
    },
  )
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  assert.equal((await stat(folder)).mode & 0o777, 0o700)

  await summaryOnWrite(env, dir, () => 1500, process.pid, null, quiet)?.(saved)
  assert.equal((await summaryAt(path)).writtenAt, 1000)

  const running = await updateState(dir, 's1', s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  await summaryOnWrite(env, dir, () => 2000, null, null, quiet)?.(running)
  const second = await summaryAt(path)
  assert.deepEqual([second.pid, second.writtenAt, second.isTurnRunning], [process.pid, 2000, true])
})

test("a summary write removes the Codex summaries whose process ended, and keeps running ones, unreadable ones and other clients' summaries", async () => {
  const dir = tempDir()
  const stateHome = tempDir()
  const env = { XDG_STATE_HOME: stateHome }
  const folder = join(stateHome, 'inbox', 'summaries')
  await updateState(dir, 's2', s => s)
  await summaryOnWrite(env, dir, () => 1000, process.pid, null, quiet)?.(await readState(dir, 's2'))
  const kept = await summaryAt(join(folder, 'codex-s2.json'))
  const ended = endedPid()
  const other = (client: string, sessionId: string, pid: number) =>
    writeFile(join(folder, `${client}-${sessionId}.json`), JSON.stringify({ ...kept, client, sessionId, pid }))
  await other('codex', 'ended', ended)
  await other('codex', 'running', process.pid)
  await other('omp', 'ended', ended)
  await writeFile(join(folder, 'codex-unreadable.json'), 'not json')

  await updateState(dir, 's2', s => ({ ...s, root: '/repo' }))
  await summaryOnWrite(env, dir, () => 2000, process.pid, null, quiet)?.(await readState(dir, 's2'))

  assert.deepEqual((await readdir(folder)).sort(), [
    'codex-running.json',
    'codex-s2.json',
    'codex-unreadable.json',
    'omp-ended.json',
  ])
})

test("a chat's end removes its summary and the registry entry an earlier build wrote, a later write brings neither back, and its next start writes the summary again", async () => {
  const dir = tempDir()
  const stateHome = tempDir()
  const env = { XDG_STATE_HOME: stateHome }
  const path = join(stateHome, 'inbox', 'summaries', 'codex-s1.json')
  const registryEntry = join(stateHome, 'inbox', 'registry', 'codex-s1.json')
  const onWrite = summaryOnWrite(env, dir, () => 1000, process.pid, null, quiet)
  const deps = { ...hookDeps(dir), onWrite, removeSummary: (id: string) => removeEndedSummary(env, dir, 'codex', id) }

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'startup' }), deps)
  assert.equal(existsSync(path), true)
  const written = await readFile(path, 'utf8')
  await mkdir(join(stateHome, 'inbox', 'registry'), { recursive: true })
  await writeFile(registryEntry, '{}')

  await handleHook(input('SessionEnd', { cwd: '/repo' }), deps)
  assert.deepEqual([existsSync(path), existsSync(registryEntry)], [false, false])
  assert.equal((await readState(dir, 's1')).endedAt, 1000)
  await onWrite?.(await readState(dir, 's1'))
  assert.equal(existsSync(path), false)
  await writeFile(path, written)
  await onWrite?.(await readState(dir, 's1'))
  assert.equal(existsSync(path), false)

  await handleHook(input('SessionStart', { cwd: '/repo', source: 'resume' }), deps)
  assert.equal((await readState(dir, 's1')).endedAt, null)
  assert.equal(existsSync(path), true)

  await handleHook(input('SessionEnd', { session_id: 'unseen' }), deps)
  assert.equal(existsSync(join(dir, 'sessions', 'unseen.json')), false)
})

test('the server applies the presses scoped inboxes write for chats whose summary names its Codex, and the summary says how each press went', async () => {
  const dir = tempDir()
  const stateHome = tempDir()
  const env = { XDG_STATE_HOME: stateHome }
  const presses = join(stateHome, 'inbox', 'presses')
  const outcomes = pressOutcomeMap()
  const onWrite = summaryOnWrite(env, dir, Date.now, process.pid, outcomes, quiet)
  const item = {
    kind: 'task' as const,
    label: null,
    from: 'record' as const,
    options: [],
    rec: null,
    turn: 1,
    at: 1,
    helps: [],
  }
  await updateState(dir, 's1', s => ({ ...s, ledger: { ...s.ledger, items: [{ ...item, id: 'i1', ask: 'Ship it' }] } }))
  await onWrite?.(await readState(dir, 's1'))
  await updateState(dir, 'other', s => s)
  await summaryOnWrite(env, dir, Date.now, endedPid(), null, quiet)?.(await readState(dir, 'other'))
  const now = Date.now()
  const pressAt = async (sessionId: string, pressId: string, press: RowPress, pressedAt: number) => {
    await mkdir(join(presses, sessionId), { recursive: true })
    await writeFile(join(presses, sessionId, `${pressId}.json`), pressFileText(pressId, pressedAt, press, NO_HOLDS))
  }
  await pressAt('s1', `${now}-a-1`, { action: 'done', id: 'i1' }, now)
  await pressAt('s1', `${now}-b-1`, { action: 'done', id: 'gone' }, now)
  await pressAt('s1', `${now}-c-1`, { action: 'previews', id: 'i1' }, now)
  await pressAt('s1', `${now - 200_000}-d-1`, { action: 'dismiss', id: 'i1' }, now - 200_000)
  await pressAt('other', `${now}-e-1`, { action: 'done', id: 'i1' }, now)

  const following: { stop: (() => void) | null } = { stop: null }
  makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: Date.now,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
    onWrite,
    followLocalPresses: apply => {
      following.stop = followLocalPresses(
        env,
        'codex',
        apply,
        outcomes,
        async id => onWrite?.(await readState(dir, id)),
        Promise.resolve(process.pid),
        quiet,
      )
    },
  })
  const summaryOutcomes = async () =>
    Object.fromEntries(
      Object.entries((await summaryAt(join(stateHome, 'inbox', 'summaries', 'codex-s1.json'))).pressOutcomes ?? {}).map(
        ([pressId, o]) => [pressId, o.outcome],
      ),
    )
  const hasPending = async () =>
    Object.keys(await summaryOutcomes()).length < 4 || (await readdir(join(presses, 's1'))).length > 0
  for (let tries = 0; tries < 300 && (await hasPending()); tries++)
    await new Promise(resolve => setTimeout(resolve, 50))
  following.stop?.()

  assert.deepEqual(await summaryOutcomes(), {
    [`${now}-a-1`]: 'applied',
    [`${now}-b-1`]: 'stale',
    [`${now}-c-1`]: 'refused',
    [`${now - 200_000}-d-1`]: 'expired',
  })
  assert.deepEqual(await readdir(join(presses, 's1')), [])
  assert.deepEqual(await readdir(join(presses, 'other')), [`${now}-e-1.json`])
  assert.deepEqual((await readState(dir, 's1')).ledger.items, [])
})

test('the server applies a press left from an earlier Codex process once the summaries folder reports that a summary names its Codex', async t => {
  const watches = heldWatches(t)
  const dir = tempDir()
  const stateHome = tempDir()
  const env = { XDG_STATE_HOME: stateHome }
  const folder = join(stateHome, 'inbox', 'presses', 's1')
  const outcomes = pressOutcomeMap()
  await updateState(dir, 's1', s => s)
  await summaryOnWrite(env, dir, Date.now, endedPid(), null, quiet)?.(await readState(dir, 's1'))
  const now = Date.now()
  const pressId = `${now}-a-1`
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, `${pressId}.json`),
    pressFileText(pressId, now, { action: 'done', id: 'gone' }, NO_HOLDS),
  )
  const following: { stop: (() => void) | null } = { stop: null }
  makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: Date.now,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
    followLocalPresses: apply => {
      following.stop = followLocalPresses(env, 'codex', apply, outcomes, undefined, Promise.resolve(process.pid), quiet)
    },
  })
  await new Promise(resolve => setTimeout(resolve, 700))
  assert.deepEqual(await readdir(folder), [`${pressId}.json`])

  await summaryOnWrite(env, dir, Date.now, process.pid, null, quiet)?.(await readState(dir, 's1'))
  const summaryChanged = watches.get(join(stateHome, 'inbox', 'summaries'))
  if (!summaryChanged) throw new Error('the summaries folder is not watched')
  summaryChanged('rename', 'codex-s1.json')
  for (let tries = 0; tries < 100 && (await readdir(folder)).length > 0; tries++)
    await new Promise(resolve => setTimeout(resolve, 50))
  following.stop?.()

  assert.deepEqual(await readdir(folder), [])
  assert.equal(outcomes.of('s1')[pressId]?.outcome, 'stale')
})
