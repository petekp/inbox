import { afterEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { claimPath, herdrTerminal, readClaim } from '../../node-host/herdr-terminal'
import type { RunWithInput } from '../../node-host/run'
import { herdrOnWrite } from '../src/host'
import { makeServer } from '../src/server'
import { agyStore } from '../src/state'
import type { AgyState } from '../src/state'

const NOW = 1_800_000_000_000
const ENDED_PID = 999_999
const ROOT = '14f0c1d2-0000-4000-8000-000000000001'
const OTHER = '14f0c1d2-0000-4000-8000-000000000002'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function eventually(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('the condition never held')
}

async function resumedTerminal(saved: (s: AgyState) => AgyState) {
  const home = await mkdtemp(join(tmpdir(), 'agy-resumed-'))
  folders.push(home)
  const dir = join(home, 'data')
  const appHome = join(home, 'herdr')
  const env = { HOME: home, HERDR_APP_HOME: appHome, HC_TERMINAL_ID: 't1' }
  const run: RunWithInput = async args => ({
    code: 0,
    stdout: args[1] === 'get' ? JSON.stringify({ status: { app: 'antigravity', state: 'idle' }, status_ms: 1 }) : '',
    stderr: '',
  })
  const log = () => undefined
  await herdrTerminal(env, 'antigravity', run, dir, ENDED_PID, log)?.start(ROOT)
  await agyStore.updateState(dir, ROOT, saved, () => NOW)
  const terminal = herdrTerminal(env, 'antigravity', run, dir, process.pid, log)
  const open: { ids: string[] } = { ids: [] }
  const timers: (() => void)[] = []
  const server = () =>
    makeServer({
      dir,
      startedAt: NOW,
      now: () => NOW,
      run,
      home,
      comparePage: join(dir, 'compare-page.html'),
      after: (_ms, fn) => {
        timers.push(fn)
        return () => undefined
      },
      version: 'test',
      agyPid: process.pid,
      activation: async () => ({ isHost: true, mode: 'herdr', terminal: 't1', process: '1-start', agyPath: null }),
      hcs: ['hc'],
      every: () => () => undefined,
      onWrite: herdrOnWrite(env, run, dir, () => NOW, home, 'test'),
      herdrTerminal: terminal,
      conversations: async () => open.ids,
      watchLocks: () => () => undefined,
      log,
    })
  const published = (id: string) => join(appHome, 'inbox', 'sessions', `${id}.json`)

  return {
    dir,
    open,
    server,
    terminal,
    openIn: async (terminalId: string, id: string, at: number) => {
      const other = herdrTerminal({ ...env, HC_TERMINAL_ID: terminalId }, 'antigravity', run, dir, process.ppid, log)
      await other?.start(id)
      await utimes(claimPath(dir, terminalId), new Date(at), new Date(at))
    },
    name: async (id: string) => {
      await terminal?.start(id)
      await mkdir(join(dir, 'processes'), { recursive: true })
      await writeFile(join(dir, 'processes', '1-start.json'), JSON.stringify({ root: id, running: null }))
    },
    isPublished: (id: string) => existsSync(published(id)),
    published: async (id: string) => JSON.parse(await readFile(published(id), 'utf8')) as Record<string, unknown>,
    later: () => {
      for (const fn of timers.splice(0)) fn()
    },
  }
}

test('a conversation Herdr opened again publishes its session before any message', async () => {
  const t = await resumedTerminal(s => ({ ...s, endedAt: NOW - 1_000 }))
  await t.terminal?.end(ROOT)
  const server = t.server()
  await server.ready
  expect(t.isPublished(ROOT)).toBe(false)

  t.open.ids = [ROOT]
  await eventually(() => (t.later(), t.isPublished(ROOT)))

  expect((await t.published(ROOT)).terminal).toBe('t1')
  expect(await readClaim(t.dir, 't1')).toEqual({ sessionId: ROOT, pid: process.pid, isEnded: false })
  expect((await agyStore.readState(t.dir, ROOT)).endedAt).toBeNull()

  await server.end()
  expect(t.isPublished(ROOT)).toBe(false)
  expect((await agyStore.readState(t.dir, ROOT)).endedAt).toBe(NOW)
})

test('a conversation whose agy was killed mid-turn comes back with no turn running', async () => {
  const t = await resumedTerminal(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  t.open.ids = [ROOT]
  const server = t.server()
  await server.ready
  await eventually(() => t.isPublished(ROOT))

  const back = await agyStore.readState(t.dir, ROOT)
  expect(back.presence.isTurnRunning).toBe(false)
  expect(back.endedAt).toBeNull()
  await server.end()
})

test('the session a hook names keeps the terminal, and a resumed one it replaced ends', async () => {
  const t = await resumedTerminal(s => ({ ...s, endedAt: NOW - 1_000 }))
  t.open.ids = [ROOT]
  const server = t.server()
  await server.ready
  await eventually(() => t.isPublished(ROOT))

  await t.name(OTHER)
  await server.end()

  expect((await agyStore.readState(t.dir, ROOT)).endedAt).toBe(NOW)
  expect(t.isPublished(ROOT)).toBe(false)
})

test('a conversation another terminal opened since stays open when this one names or ends its own', async () => {
  for (const next of [OTHER, null]) {
    const t = await resumedTerminal(s => ({ ...s, endedAt: NOW - 1_000 }))
    t.open.ids = [ROOT]
    const server = t.server()
    await server.ready
    await eventually(() => t.isPublished(ROOT))

    await t.openIn('t2', ROOT, NOW + 1_000)
    if (next !== null) await t.name(next)
    await server.end()

    expect((await agyStore.readState(t.dir, ROOT)).endedAt).toBeNull()
    expect(await readClaim(t.dir, 't2')).toEqual({ sessionId: ROOT, pid: process.ppid, isEnded: false })
  }
})

test('a conversation this terminal opened after another one ends here, whatever this one names next', async () => {
  for (const next of [OTHER, null]) {
    const t = await resumedTerminal(s => ({ ...s, endedAt: NOW - 1_000 }))
    await t.openIn('t2', ROOT, NOW - 500)
    t.open.ids = [ROOT]
    const server = t.server()
    await server.ready
    await eventually(() => t.isPublished(ROOT))

    if (next !== null) await t.name(next)
    await server.end()

    expect(t.isPublished(ROOT)).toBe(false)
    expect((await agyStore.readState(t.dir, ROOT)).endedAt).toBe(NOW)
  }
})
