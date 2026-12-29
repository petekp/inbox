import { afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { rowVersion } from '../../core/domain/preconditions'
import type { ApplyPress } from '../../core/remote/herdr-app'
import { startTurn, turnStarted } from '../../core/runtime/session-turns'
import { NO_HOLDS } from '../../core/view/timing'
import { makeServer } from '../src/server'
import type { Handover } from '../src/server'
import { agyStore } from '../src/state'
import type { AgyState } from '../src/state'

const NOW = 1_800_000_000_000
const ROOT = 'root-1'
const EMPTY_PROMPT = '──────\n>\n──────\n? for shortcuts'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const settled = () => new Promise(resolve => setTimeout(resolve, 100))

async function herdrServer(dir: string, clock: { now: number }, handover: Handover | null = null) {
  const timers: { at: number; fn: () => void }[] = []
  const sends: string[] = []
  const notified: unknown[] = []
  let applyPress: ApplyPress | null = null
  let onHeard: ((id: string) => void) | null = null
  const stdoutOf = (command = '') => {
    if (command === 'read') return JSON.stringify({ complete: true, how: 'screen', text: EMPTY_PROMPT })
    if (command !== 'get') return ''
    return JSON.stringify({ status: { app: 'antigravity', state: 'idle' }, status_ms: 1, foreground: { pid: 1 } })
  }
  const server = makeServer({
    dir,
    startedAt: NOW,
    now: () => clock.now,
    handover,
    run: async args => {
      if (args[1] === 'send') sends.push(args.at(-1) ?? '')
      return { code: 0, stdout: stdoutOf(args[1]), stderr: '' }
    },
    home: dir,
    comparePage: join(dir, 'compare-page.html'),
    after: (ms, fn) => {
      const timer = { at: clock.now + ms, fn }
      timers.push(timer)
      return () => {
        const i = timers.indexOf(timer)
        if (i !== -1) timers.splice(i, 1)
      }
    },
    version: 'test',
    agyPid: 1,
    activation: async () => ({ isHost: true, mode: 'herdr', terminal: 't1', process: '1-start', agyPath: null }),
    hcs: ['hc'],
    every: () => () => undefined,
    followHerdrPresses: apply => {
      applyPress = apply
      return () => undefined
    },
    followSaves: heard => {
      onHeard = heard
      return () => undefined
    },
    notify: message => void notified.push(message.method),
    log: () => undefined,
  })
  await server.ready

  return {
    server,
    sends,
    notified,
    press: async (id: string, press: Record<string, unknown>) => {
      if (!applyPress) throw new Error('The server follows no presses')
      const file = {
        format: 1,
        id: `press-${clock.now}`,
        pressedAt: clock.now,
        press: { ...press, id },
        when: [{ kind: 'row-version', row: id, version: rowVersion(await agyStore.readState(dir, ROOT), id) }],
        holds: NO_HOLDS,
      }
      const started = await applyPress(ROOT, file as unknown as Parameters<ApplyPress>[1])
      if (!started) throw new Error('Press did not start')
      await started.waiting?.()
      await settled()
    },
    pass: async (ms: number) => {
      clock.now += ms
      for (const timer of timers.filter(t => t.at <= clock.now)) {
        timers.splice(timers.indexOf(timer), 1)
        timer.fn()
      }
      await settled()
    },
    save: async (change: (s: AgyState) => AgyState) => {
      await agyStore.updateState(dir, ROOT, change, () => clock.now)
      onHeard?.(ROOT)
      await settled()
    },
  }
}

test('in a terminal, a newer build waits until an answer queued behind a turn reached agy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-herdr-reload-'))
  folders.push(dir)
  const clock = { now: NOW }
  const s = await herdrServer(dir, clock)
  for (const ask of ['Ship A?', 'Ship B?'])
    await s.server({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'record',
        arguments: { kind: 'question', ask, context: 'Ready.', options: ['Yes', 'No'] },
        _meta: { 'antigravity.google/root_conversation_id': ROOT },
      },
    })
  await s.save(x => turnStarted(startTurn(x), clock.now))
  const [first, second] = (await agyStore.readState(dir, ROOT)).ledger.items
  if (!first || !second) throw new Error('The questions were not recorded')

  await s.press(first.id, { action: 'answer', option: 'Yes' })
  await s.pass(4_000)
  await s.press(second.id, { action: 'answer', option: 'Yes' })
  await s.pass(3_000)
  const pending = await agyStore.readState(dir, ROOT)
  expect(pending.ledger.items).toEqual([])
  expect(pending.lastActions[second.id]?.delivery?.state).toBe('held')
  await s.press(second.id, { action: 'undo' })
  const undone = await agyStore.readState(dir, ROOT)
  expect(undone.ledger.items.map(i => i.id)).toEqual([second.id])
  await s.pass(10_000)
  expect((await agyStore.readState(dir, ROOT)).held).toHaveLength(1)
  expect(s.server.isIdle()).toBe(false)

  await s.save(x => ({ ...x, presence: { ...x.presence, isTurnRunning: false } }))
  expect(s.sends).toHaveLength(1)
  expect(s.sends[0]).toContain('Ship A?')
  expect(s.server.isIdle()).toBe(false)

  await s.save(x => ({ ...x, sent: [] }))
  expect(s.server.isIdle()).toBe(true)

  const next = await herdrServer(dir, clock, s.server.handover())
  s.server.stop()
  await next.save(x => x)
  expect(next.notified).toEqual(['notifications/tools/list_changed'])
  expect(next.sends).toEqual([])
  const saved = await agyStore.readState(dir, ROOT)
  expect(saved.ledger.items.map(i => i.id)).toEqual([second.id])
})
