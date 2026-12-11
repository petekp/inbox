import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { StartedFile } from '../../core/remote/herdr-app'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { startTurn, turnStarted } from '../../core/runtime/session-turns'
import { NO_HOLDS } from '../../core/view/timing'
import { makeServer, sessionOf } from '../src/server'
import type { ServerActivation, ServerDeps } from '../src/server'
import type { EventStream } from '../src/server-terminal'
import { agyStore } from '../src/state'

const AGY_PID = 4242
const NOW = 1_800_000_000_000
const HOST: ServerActivation = { isHost: true, terminal: 't1', process: '4242-start' }
const ROOT_META = 'antigravity.google/root_conversation_id'
const QUESTION = { kind: 'question', ask: 'Ship the fix today?', context: 'The fix is ready.', options: ['Yes', 'No'] }

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

type Captured = {
  applyHerdr?: (sessionId: string, file: HerdrFile) => Promise<StartedFile>
  heard?: (sessionId: string) => void
}

const hcGetText = (state: string, statusMs: number) =>
  JSON.stringify({ status: { app: 'antigravity', state }, status_ms: statusMs, foreground: { pid: AGY_PID } })

const statusLine = (terminal: string, state: string, statusMs: number) =>
  JSON.stringify({
    method: 'event',
    params: { type: 'status', terminal, data: { status: { app: 'antigravity', state }, status_ms: statusMs } },
  })

function linesOf(lines: string[], ready: Promise<void>): EventStream {
  return {
    lines: (async function* () {
      await ready
      for (const line of lines) yield line
    })(),
    stop: () => undefined,
  }
}

async function harness(
  options: { activation?: ServerActivation; events?: string[]; eventsReady?: Promise<void> } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'agy-server-'))
  folders.push(dir)
  const runs: string[][] = []
  const stopped: string[] = []
  const ended: string[] = []
  const removed: string[] = []
  const captured: Captured = {}
  const { events } = options
  const deps: ServerDeps = {
    dir,
    now: () => NOW,
    run: async args => {
      runs.push(args)
      return { code: 0, stdout: args[1] === 'get' ? hcGetText('idle', 1) : '', stderr: '' }
    },
    home: dir,
    comparePage: join(dir, 'compare-page.html'),
    after: () => () => undefined,
    version: 'test',
    agyPid: AGY_PID,
    activation: async () => options.activation ?? HOST,
    hcs: ['hc'],
    ...(events ? { spawn: () => linesOf(events, options.eventsReady ?? Promise.resolve()) } : {}),
    every: () => () => void stopped.push('clock'),
    followHerdrPresses: apply => {
      captured.applyHerdr = apply
      return () => void stopped.push('herdr presses')
    },
    followSaves: heard => {
      captured.heard = heard
      return () => void stopped.push('saves')
    },
    herdrTerminal: { start: async () => undefined, end: async id => void ended.push(id) },
    removeSummary: async id => void removed.push(id),
    log: () => undefined,
  }
  const server = makeServer(deps)
  const call = (name: string, args: Record<string, unknown>, root?: string) =>
    server({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name, arguments: args, ...(root ? { _meta: { [ROOT_META]: root } } : {}) },
    })
  const tracked = async (root: string) => {
    await mkdir(join(dir, 'processes'), { recursive: true })
    await writeFile(join(dir, 'processes', '4242-start.json'), JSON.stringify({ root, running: null, paused: null }))
  }

  return { dir, server, call, tracked, runs, stopped, ended, removed, captured }
}

async function eventually(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('the condition never held')
}

const toolsOf = (reply: Record<string, unknown> | null) => (reply?.result as { tools: { name: string }[] }).tools

test('lists the inbox tools, each always loaded, only when this agy process runs the host', async () => {
  const host = await harness()
  const other = await harness({ activation: { isHost: false, why: 'agy runs one prompt and exits' } })
  const list = { jsonrpc: '2.0' as const, id: 1, method: 'tools/list' }

  const tools = toolsOf(await host.server(list)) as { name: string; _meta: Record<string, unknown> }[]

  expect(tools.map(t => t.name)).toEqual(['record', 'close', 'order_prs'])
  expect(tools.every(t => t._meta['antigravity/alwaysLoad'] === true)).toBe(true)
  expect(toolsOf(await other.server(list))).toEqual([])
})

test('refuses server/discover as an unknown method and answers no notification', async () => {
  const { server } = await harness()

  const discover = await server({ jsonrpc: '2.0', id: 1, method: 'server/discover' })

  expect((discover?.error as { code: number }).code).toBe(-32601)
  expect(await server({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
})

test("reads a call's session from the root conversation agy names in its _meta", () => {
  expect(sessionOf({ _meta: { [ROOT_META]: 'root-1', 'antigravity.google/conversation_id': 'child-1' } })).toBe(
    'root-1',
  )
  expect(sessionOf({ _meta: {} })).toBeNull()
  expect(sessionOf(undefined)).toBeNull()
})

test('saves a recorded question to the conversation the call names', async () => {
  const { dir, call } = await harness()

  const reply = await call('record', QUESTION, 'root-1')

  expect((reply?.result as { isError?: boolean }).isError).toBeUndefined()
  const s = await agyStore.readState(dir, 'root-1')
  expect(s.ledger.items.map(i => i.ask)).toEqual(['Ship the fix today?'])
})

test("saves a call that names no conversation to the root in its process's tracker", async () => {
  const { dir, call, tracked } = await harness()
  await tracked('root-2')

  await call('record', QUESTION)

  expect((await agyStore.readState(dir, 'root-2')).ledger.items).toHaveLength(1)
})

test('types a press message into its terminal with hc send, and settles it once a hook saves its arrival', async () => {
  const { dir, server, call, runs, captured } = await harness()
  await call('record', QUESTION, 'root-1')
  await server.ready
  const row = (await agyStore.readState(dir, 'root-1')).ledger.items[0]
  const { applyHerdr, heard } = captured
  if (!row || !applyHerdr || !heard) throw new Error('the server did not follow presses and saves')

  const started = await applyHerdr('root-1', {
    format: 1,
    id: 'p1',
    pressedAt: NOW,
    press: { action: 'explain', id: row.id },
    holds: NO_HOLDS,
  })
  const finishing = started.waiting?.()
  await eventually(() => runs.some(args => args[1] === 'send'))
  await agyStore.updateState(
    dir,
    'root-1',
    s => ({ ...s, sent: [] }),
    () => NOW,
  )
  heard('root-1')
  await finishing

  const send = runs.find(args => args[1] === 'send')
  expect(send?.slice(0, 3)).toEqual(['hc', 'send', 't1'])
  expect(send?.[3]).toContain('Ship the fix today?')
  expect((await agyStore.readState(dir, 'root-1')).held).toEqual([])
})

test('ends a running turn when the terminal shows agy idle after it began', async () => {
  const startedAt = NOW - 10_000
  const turnSaved = Promise.withResolvers<void>()
  const harnessed = await harness({
    events: ['{"snapshot":true}', statusLine('t1', 'idle', startedAt + 5)],
    eventsReady: turnSaved.promise,
  })
  const { dir, server, tracked } = harnessed
  await tracked('root-3')
  await agyStore.updateState(
    dir,
    'root-3',
    s => turnStarted(startTurn(s), startedAt),
    () => startedAt,
  )
  turnSaved.resolve()

  await server.ready

  await eventually(async () => !(await agyStore.readState(dir, 'root-3')).presence.isTurnRunning)
})

test('ends the session when agy closes stdin: endedAt set, terminal claim ended, summary removed, followers stopped', async () => {
  const { dir, server, call, tracked, stopped, ended, removed } = await harness()
  await tracked('root-4')
  await call('record', QUESTION)

  await server.end()

  expect((await agyStore.readState(dir, 'root-4')).endedAt).toBe(NOW)
  expect(ended).toEqual(['root-4'])
  expect(removed).toEqual(['root-4'])
  expect(stopped.sort()).toEqual(['clock', 'herdr presses', 'saves'])
})
