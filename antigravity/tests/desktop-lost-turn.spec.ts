import { afterEach, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { lostTurn } from '../../core/domain/presence'
import type { Activation } from '../src/activation'
import { appLogPath } from '../src/app-log'
import { handleHook } from '../src/hook'
import { agyStore } from '../src/state'
import { CONV_A, CONV_META, DESKTOP, makeDesktopServer } from './desktop-world'

const folders: string[] = []
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true })
})

const APP = '99999-first'
const REQUEST = { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', content: 'run tests' }
const CANCELED = { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'CANCELED', content: 'Step was canceled' }
const LINE = {
  open: 'server.go:4014] Starting language server',
  stop: `cascade_manager.go:3616] Cancel requested for cascade ${CONV_A} (kill_background_tasks=false)`,
}

function logLine(text: string, atMs: number) {
  const at = new Date(atMs)
  const pad = (n: number, width = 2) => String(n).padStart(width, '0')
  const day = `${pad(at.getMonth() + 1)}${pad(at.getDate())}`
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`

  return `I${day} ${time}903       1 ${text}`
}

async function runningTurn(activation: Activation = { ...DESKTOP, process: APP }) {
  const app = await makeDesktopServer(folders, { process: APP })
  const transcriptPath = join(app.dir, 'transcript_full.jsonl')
  const writeSteps = (rows: Record<string, unknown>[]) =>
    writeFile(transcriptPath, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`)
  const writeLog = async (...lines: string[]) => {
    await mkdir(dirname(appLogPath(app.dir)), { recursive: true })
    await writeFile(appLogPath(app.dir), `${lines.join('\n')}\n`)
  }
  const payload = { conversationId: CONV_A, rootConversationId: CONV_A, transcriptPath, cwd: app.dir }
  const fire = (hook: Record<string, unknown>) =>
    handleHook(JSON.stringify({ ...payload, lastUserInput: '', ...hook }), {
      dir: app.dir,
      now: app.clock,
      run: async () => ({ code: 1, stdout: '', stderr: '' }),
      activation: async () => activation,
      startUpdate: () => undefined,
      log: () => undefined,
    })
  const openLine = logLine(LINE.open, app.clock() - 60_000)
  const state = async () => {
    const { presence } = await agyStore.readState(app.dir, CONV_A)
    return presence.isTurnRunning ? 'running' : lostTurn(presence) ? 'stopped' : 'idle'
  }
  const reopen = async (process: string) => {
    const next = await makeDesktopServer(folders, { dir: app.dir, process, clock0: app.clock() + 60_000 })
    await next.tool('inbox_view', {}, { [CONV_META]: CONV_A })
    const seen = await state()
    await next.server.end()
    return seen
  }

  await writeLog(openLine)
  await writeSteps([REQUEST])
  await app.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  await fire({ hookEventName: 'SessionStart' })
  await fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 1, lastUserInput: 'run tests' })
  await app.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  app.advance(10_000)

  return { app, writeSteps, writeLog, openLine, fire, state, reopen }
}

test('a turn the app quit or crashed in reads as stopped once the app opens again, until the next turn', async () => {
  const t = await runningTurn()
  await t.app.server.end()
  expect(await t.state()).toBe('idle')
  await t.writeLog(logLine(LINE.open, t.app.clock() + 30_000))
  expect(await t.reopen('99999-second')).toBe('stopped')
  expect(await t.reopen('99999-third')).toBe('stopped')

  await t.fire({ hookEventName: 'PreInvocation', invocationNum: 0, initialNumSteps: 2, lastUserInput: 'Continue' })
  expect(await t.state()).toBe('running')
})

test('a turn the person stopped just before the app quit says nothing, by the log or by the transcript', async () => {
  const logged = await runningTurn()
  await logged.writeLog(logged.openLine, logLine(LINE.stop, logged.app.clock()))
  await logged.app.server.end()
  expect(await logged.reopen('99999-second')).toBe('idle')

  const written = await runningTurn()
  await written.app.server.end()
  await written.writeSteps([REQUEST, CANCELED])
  expect(await written.reopen('99999-second')).toBe('idle')
})

test('a turn whose app log is missing or starts after it says nothing', async () => {
  const late = await runningTurn()
  await late.writeLog(logLine(LINE.open, late.app.clock()))
  await late.app.server.end()
  expect(await late.reopen('99999-second')).toBe('idle')

  const missing = await runningTurn()
  await rm(appLogPath(missing.app.dir))
  await missing.app.server.end()
  expect(await missing.reopen('99999-second')).toBe('idle')
})

test('a server that restarts inside a running app says nothing, and a stop after that is still found as the app quits', async () => {
  const t = await runningTurn()
  await t.app.server.end()
  expect(await t.reopen(APP)).toBe('idle')

  await t.writeLog(t.openLine, logLine(LINE.stop, t.app.clock() + 1_000))
  expect(await t.reopen(APP)).toBe('idle')
  expect(await t.reopen('99999-second')).toBe('idle')
})

test('a turn of the agy CLI, which records no stop, says nothing', async () => {
  const t = await runningTurn({ isHost: true, mode: 'herdr', terminal: 't1', process: APP, agyPath: null })
  await t.app.server.end()
  expect(await t.reopen('99999-second')).toBe('idle')
})

test('a command the last turn left running counts until the app that ran it has quit', async () => {
  const t = await runningTurn()
  await t.fire({ hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', error: '', fullyIdle: false })
  const workLeftIn = async () => (await agyStore.readState(t.app.dir, CONV_A)).presence.workLeftIn
  await t.app.tool('inbox_view', {}, { [CONV_META]: CONV_A })
  expect(await workLeftIn()).toBe(1)

  await t.app.server.end()
  await t.reopen('99999-second')
  expect(await workLeftIn()).toBeNull()
})
