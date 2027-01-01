import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { rowVersion } from '../../core/domain/preconditions'
import type { ApplyPress } from '../../core/remote/herdr-app'
import { startTurn, turnStarted } from '../../core/runtime/session-turns'
import { NO_HOLDS } from '../../core/view/timing'
import { AWAY_CHECK_MS } from '../../node-host/away-watch'
import type { Activation } from '../src/activation'
import { LEFT_REASON } from '../src/deliver'
import { makeServer } from '../src/server'
import { applyTurnEvent } from '../src/session'
import type { ServerDeps } from '../src/server'
import type { EventStream } from '../src/server-terminal'
import { agyStore } from '../src/state'

const AGY_PID = 4242
const NOW = 1_800_000_000_000
const HOST: Activation = { isHost: true, mode: 'herdr', terminal: 't1', process: '4242-start', agyPath: null }
const ROOT_META = 'antigravity.google/root_conversation_id'
const QUESTION = { kind: 'question', ask: 'Ship the fix today?', context: 'The fix is ready.', options: ['Yes', 'No'] }

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

type Captured = {
  tick?: () => void
  applyHerdr?: ApplyPress
  heard?: (sessionId: string) => void
  activations: number
  herdrStarts: number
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

type Options = {
  activation?: Activation
  activations?: Activation[]
  events?: string[]
  eventsReady?: Promise<void>
  pendingSend?: (signal?: AbortSignal) => Promise<{ code: number; stdout: string; stderr: string }>
  conversations?: () => Promise<readonly string[] | null>
  delegate?: ServerDeps['delegate']
}

async function harness(options: Options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'agy-server-'))
  folders.push(dir)
  const runs: string[][] = []
  const stopped: string[] = []
  const ended: string[] = []
  const removed: string[] = []
  const captured: Captured = { activations: 0, herdrStarts: 0 }
  const { events } = options
  const clock = { now: NOW }
  const timers: { at: number; fn: () => void }[] = []
  const deps: ServerDeps = {
    dir,
    startedAt: NOW,
    now: () => clock.now,
    run: async (args, opts) => {
      runs.push(args)
      if (args[1] === 'send' && options.pendingSend) return options.pendingSend(opts.signal)
      if (args[1] === 'read')
        return {
          code: 0,
          stdout: JSON.stringify({ complete: true, how: 'screen', text: '──────\n>\n──────\n? for shortcuts' }),
          stderr: '',
        }
      return { code: 0, stdout: args[1] === 'get' ? hcGetText('idle', 1) : '', stderr: '' }
    },
    home: dir,
    comparePage: join(dir, 'compare-page.html'),
    after: (ms, fn) => {
      timers.push({ at: clock.now + ms, fn })
      return () => undefined
    },
    version: 'test',
    agyPid: AGY_PID,
    activation: async () => {
      captured.activations += 1
      return options.activations?.shift() ?? options.activation ?? HOST
    },
    hcs: ['hc'],
    ...(events ? { spawn: () => linesOf(events, options.eventsReady ?? Promise.resolve()) } : {}),
    every: (ms, tick) => {
      const isAwayCheck = ms === AWAY_CHECK_MS
      if (!isAwayCheck) captured.tick = tick
      return () => void stopped.push(isAwayCheck ? 'away checks' : 'clock')
    },
    followHerdrPresses: apply => {
      captured.applyHerdr = apply
      return () => void stopped.push('herdr presses')
    },
    followSaves: heard => {
      captured.heard = heard
      return () => void stopped.push('saves')
    },
    herdrTerminal: {
      start: async () => undefined,
      end: async id => void ended.push(id),
      isHeldElsewhere: async () => false,
    },
    removeSummary: async id => void removed.push(id),
    startInHerdr: async () => void (captured.herdrStarts += 1),
    log: () => undefined,
    ...(options.conversations ? { conversations: options.conversations, watchLocks: () => () => undefined } : {}),
    ...(options.delegate ? { delegate: options.delegate } : {}),
  }
  const server = makeServer(deps)
  const call = (name: string, args: Record<string, unknown>, root?: string) =>
    server({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name,
        arguments: args,
        ...(root ? { _meta: { [ROOT_META]: root, 'antigravity.google/conversation_id': 'child-1' } } : {}),
      },
    })
  const tracked = async (root: string) => {
    await mkdir(join(dir, 'processes'), { recursive: true })
    await writeFile(join(dir, 'processes', '4242-start.json'), JSON.stringify({ root, running: null, paused: null }))
  }

  const later = (ms: number) => {
    clock.now += ms
    const due = timers.filter(t => t.at <= clock.now)
    for (const t of due) timers.splice(timers.indexOf(t), 1)
    for (const t of due) t.fn()
    captured.tick?.()
  }

  return { dir, server, call, tracked, later, runs, stopped, ended, removed, captured }
}

async function eventually(check: () => Promise<boolean> | boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('the condition never held')
}

const toolsOf = (reply: Record<string, unknown> | null) => (reply?.result as { tools: { name: string }[] }).tools

test('lists the inbox tools, none always loaded, only when this agy process runs the host', async () => {
  const host = await harness()
  const other = await harness({ activation: { isHost: false, why: 'agy runs one prompt and exits' } })
  const list = { jsonrpc: '2.0' as const, id: 1, method: 'tools/list' }

  const tools = toolsOf(await host.server(list)) as { name: string; _meta?: unknown }[]

  expect(tools.map(t => t.name)).toEqual(['record', 'close', 'order_prs', 'set_milestones'])
  expect(tools.every(t => t._meta === undefined)).toBe(true)
  expect(toolsOf(await other.server(list))).toEqual([])
})

test('retries an activation that could not decide, lists the tools meanwhile, and starts the host once it decides', async () => {
  const undecided: Activation = { isHost: false, why: 'could not read the Herdr terminal', isUndecided: true }
  const h = await harness({ activations: [undecided, undecided] })
  const list = { jsonrpc: '2.0' as const, id: 1, method: 'tools/list' }

  expect(toolsOf(await h.server(list)).map(t => t.name)).toEqual(['record', 'close', 'order_prs', 'set_milestones'])
  const early = await h.call('record', QUESTION, 'root-1')
  expect((early?.result as { isError?: boolean }).isError).toBe(true)
  expect(h.captured.applyHerdr).toBeUndefined()

  await eventually(() => (h.later(1_000), h.captured.activations === 2))
  expect(h.captured.applyHerdr).toBeUndefined()
  await eventually(() => (h.later(2_000), h.captured.activations === 3))
  expect(await h.server.ready).toBe(true)

  expect(h.captured.applyHerdr).toBeDefined()
  const reply = await h.call('record', QUESTION, 'root-1')
  expect((reply?.result as { isError?: boolean }).isError).toBeUndefined()
})

test('keeps the Herdr mod current and sweeps old sessions once, when this agy process turns out to run the host', async () => {
  const undecided: Activation = { isHost: false, why: 'could not read the Herdr terminal', isUndecided: true }
  const other = await harness({ activation: { isHost: false, why: 'agy runs one prompt and exits' } })
  const h = await harness({ activations: [undecided] })

  expect(await other.server.ready).toBe(false)
  expect(other.captured.herdrStarts).toBe(0)
  expect(h.captured.herdrStarts).toBe(0)
  await eventually(() => (h.later(1_000), h.captured.activations === 2))
  expect(await h.server.ready).toBe(true)
  expect(h.captured.herdrStarts).toBe(1)
})

test('an end stops the activation retries', async () => {
  const undecided: Activation = { isHost: false, why: 'could not read the Herdr terminal', isUndecided: true }
  const h = await harness({ activations: [undecided] })

  await h.server.end()

  expect(await h.server.ready).toBe(false)
  expect(h.captured.applyHerdr).toBeUndefined()
})

test('refuses server/discover as an unknown method and answers no notification', async () => {
  const { server } = await harness()

  const discover = await server({ jsonrpc: '2.0', id: 1, method: 'server/discover' })

  expect((discover?.error as { code: number }).code).toBe(-32601)
  expect(await server({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
})

test('saves a recorded question to the conversation the call names', async () => {
  const { dir, call } = await harness()

  const reply = await call('record', QUESTION, 'root-1')

  expect((reply?.result as { isError?: boolean }).isError).toBeUndefined()
  const s = await agyStore.readState(dir, 'root-1')
  expect(s.ledger.items.map(i => i.ask)).toEqual(['Ship the fix today?'])
})

test("a child's set_milestones call sets no goal and says who may", async () => {
  const h = await harness()
  const milestones = [{ name: 'Drawn' }, { name: 'Built' }]

  const reply = await h.call('set_milestones', { goal: 'Sync rewritten', milestones }, 'root-1')

  expect(JSON.stringify(reply)).toContain('only the main agent sets')
  expect((await agyStore.readState(h.dir, 'root-1')).ledger.overview).toBeNull()
})

test('in a delegate session, refuses a recorded question and saves nothing', async () => {
  const { dir, call } = await harness({ delegate: async () => ({ parent: 't0' }) })

  const reply = await call('record', QUESTION, 'root-1')

  const answer = (reply?.result as { content: { text: string }[] }).content[0]?.text ?? ''
  expect(answer).toMatch(/^Not recorded: this is a delegate session.*Herdr terminal t0/)
  expect((await agyStore.readState(dir, 'root-1')).ledger.items).toEqual([])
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
  const finishing = started?.waiting?.()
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
  expect(stopped.sort()).toEqual(['away checks', 'clock', 'herdr presses', 'saves'])
})

async function draftAfterReply(root: string, open: readonly string[], pendingSend?: Options['pendingSend']) {
  const replied = Promise.withResolvers<void>()
  const events = ['{"snapshot":true}', statusLine('t1', 'done', NOW - 2_000), statusLine('t1', 'idle', NOW - 1_000)]
  const h = await harness({ events, eventsReady: replied.promise, pendingSend, conversations: async () => open })
  await h.tracked(root)
  await h.call('record', QUESTION, root)
  replied.resolve()
  await h.server.ready
  await eventually(async () => (await agyStore.readState(h.dir, root)).conversationUnknownSince === NOW - 1_000)
  const asked = await agyStore.readState(h.dir, root)
  const row = asked.ledger.items[0]
  const { applyHerdr, heard } = h.captured
  if (!row || !applyHerdr || !heard) throw new Error('the server did not follow presses and saves')
  const started = await applyHerdr(root, {
    format: 1,
    id: 'p1',
    pressedAt: NOW,
    press: { action: 'answer', id: row.id, option: 'Yes' },
    when: [{ kind: 'row-version', row: row.id, version: rowVersion(asked, row.id) }],
    holds: NO_HOLDS,
  })

  const finishing = started?.waiting?.()
  h.later(UNDO_WAIT_MS)

  return { ...h, row, heard, finishing }
}

const UNDO_WAIT_MS = 10_000

const sends = (runs: string[][]) => runs.filter(args => args[1] === 'send')

test('an answer pressed over a draft typed after a reply goes to the same conversation, word for word', async () => {
  const { dir, runs, row, heard, finishing } = await draftAfterReply('root-5', ['root-5'])

  await eventually(() => sends(runs).length > 0, 1_000)
  await agyStore.updateState(
    dir,
    'root-5',
    s => ({ ...s, sent: [] }),
    () => NOW,
  )
  heard('root-5')
  await finishing
  const isSent = async () => {
    const x = await agyStore.readState(dir, 'root-5')
    const delivery = x.lastActions[row.id]?.delivery
    return x.held.length === 0 && delivery?.state === 'queued' && delivery.sentAt !== undefined
  }
  await eventually(isSent)

  expect(sends(runs)).toEqual([['hc', 'send', 't1', 'Re "Ship the fix today?": Yes']])
  const s = await agyStore.readState(dir, 'root-5')
  expect(s.lastActions[row.id]?.delivery).toMatchObject({
    state: 'queued',
    message: 'Re "Ship the fix today?": Yes',
    sentAt: NOW + UNDO_WAIT_MS,
  })
  expect(s.ledger.items).toEqual([])
})

test('an answer pressed after /clear opened another conversation reads Not sent before any hook, and its question reopens', async () => {
  const { dir, runs, row, finishing } = await draftAfterReply('root-6', ['root-7'])

  await finishing
  await eventually(
    async () => (await agyStore.readState(dir, 'root-6')).lastActions[row.id]?.delivery?.state === 'failed',
  )

  expect(sends(runs)).toEqual([])
  const s = await agyStore.readState(dir, 'root-6')
  expect([s.endedAt, s.held, s.sent]).toEqual([null, [], []])
  expect(s.lastActions[row.id]?.delivery).toMatchObject({ state: 'failed', reason: LEFT_REASON })
  expect(s.ledger.items.map(i => i.ask)).toEqual(['Ship the fix today?'])
})

test('replacing a conversation while the answer is in flight settles the press and reopens the old question', async () => {
  const send = (signal?: AbortSignal) =>
    new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
      signal?.addEventListener('abort', () => setTimeout(() => resolve({ code: -1, stdout: '', stderr: 'aborted' }), 5))
    })
  const { dir, runs, row, heard, finishing } = await draftAfterReply('before', ['before'], send)
  await eventually(() => sends(runs).length === 1)
  const left = { kind: 'left' as const, session: 'before', next: 'after' }
  await agyStore.updateState(
    dir,
    'before',
    s => applyTurnEvent(s, left, { now: NOW, isOpen: false, reply: '' }).state,
    () => NOW,
  )
  await agyStore.updateState(
    dir,
    'after',
    s => s,
    () => NOW,
  )
  heard('after')
  await finishing
  const state = await agyStore.readState(dir, 'before')
  expect(state.lastActions[row.id]?.delivery?.state).toBe('failed')
  expect(state.ledger.items.map(i => i.id)).toEqual([row.id])
  expect(sends(runs)).toHaveLength(1)
})
