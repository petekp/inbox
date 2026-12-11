import { expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TIMED_OUT_CODE } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import type { CallReport } from '../../core/runtime/session-host'
import { acpAsk, INBOX_MODEL, prepareGeminiDir } from '../src/inbox-model'

const FAKE = join(import.meta.dir, 'fixtures', 'fake-acp.ts')
const KIND = { call: 'ledger', reads: 'reply', isRetry: false } as const

async function call(mode: string, timeoutMs?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-acp-'))
  const cliDir = join(dir, 'antigravity-cli')
  mkdirSync(join(cliDir, 'brain', 'fake-session'), { recursive: true })
  mkdirSync(join(cliDir, 'conversations'), { recursive: true })
  writeFileSync(join(cliDir, 'conversations', 'fake-session.db'), '')
  const log = join(dir, 'acp.jsonl')
  const cleaned: string[][] = []
  const run: Run = async args => {
    cleaned.push(args)
    return { code: 0, stdout: '', stderr: '' }
  }
  const ask = acpAsk({
    agy: 'agy',
    geminiDir: join(dir, 'gemini'),
    cliDir,
    workDir: dir,
    env: { HC_TERMINAL_ID: 't31', FAKE_ACP_MODE: mode, FAKE_ACP_LOG: log },
    run,
    spawn: (args, opts) => spawn(process.execPath, [FAKE, ...args], opts),
    timeoutMs,
  })
  const reports: CallReport[] = []
  try {
    const answer = await ask('the prompt', 'the system text', KIND, r => reports.push(r))
    const received = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
    const isConversationLeft =
      existsSync(join(cliDir, 'brain', 'fake-session')) || existsSync(join(cliDir, 'conversations', 'fake-session.db'))

    return { answer, reports, received, cleaned, isConversationLeft }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a call asks for the model with the system text appended, rejects every permission and deletes its conversation', async () => {
  const r = await call('answer')
  expect(r.answer).toBe('NEW: decide | 1 | Use Node or Python? | Node / Python | Node')
  expect(r.reports).toEqual([{ model: INBOX_MODEL }])
  const [start, ...messages] = r.received
  expect(start).toEqual({
    argv: ['acp', '--gemini-dir', expect.any(String), '--disable-telemetry'],
    osc: 'off',
    terminal: null,
  })
  const byMethod = (method: string) => messages.find(m => m.method === method)?.params
  expect(byMethod('session/new')._meta).toEqual({ antigravity: { systemPrompt: { append: 'the system text' } } })
  expect(byMethod('session/set_config_option')).toEqual({
    sessionId: 'fake-session',
    configId: 'model',
    value: INBOX_MODEL,
  })
  expect(byMethod('session/prompt').prompt).toEqual([{ type: 'text', text: 'the prompt' }])
  expect(messages.find(m => m.id === 'perm-1').result).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } })
  expect(r.cleaned).toEqual([['agy', 'conversations', 'clean', '--yes', 'fake-session']])
  expect(r.isConversationLeft).toBe(false)
})

test('a refused sign-in reports the sign-in cause', async () => {
  const r = await call('sign-in')
  expect(r.answer).toBeNull()
  expect(r.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/new: Authentication required', cause: 'sign-in' },
  ])
  expect(r.cleaned).toEqual([])
})

test('an error answer and an empty reply report their causes, and still delete the conversation', async () => {
  const failed = await call('error')
  expect(failed.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/prompt: model overloaded', cause: 'error' },
  ])
  expect(failed.isConversationLeft).toBe(false)
  const empty = await call('empty')
  expect(empty.reports).toEqual([{ model: INBOX_MODEL, cause: 'no-reply' }])
  expect(empty.cleaned.length).toBe(1)
})

test('a process that dies or hangs reports the process', async () => {
  const crashed = await call('crash')
  expect(crashed.answer).toBeNull()
  expect(crashed.reports[0]?.cause).toBe('process')
  expect(crashed.reports[0]?.process).toEqual({
    cli: 'agy',
    code: 3,
    stderr: 'panic: lost the model connection',
    signal: null,
    errorCode: null,
    timeoutMs: null,
  })
  expect(crashed.isConversationLeft).toBe(false)
  const hung = await call('hang', 300)
  expect(hung.reports[0]?.cause).toBe('process')
  expect(hung.reports[0]?.process?.code).toBe(TIMED_OUT_CODE)
  expect(hung.reports[0]?.process?.timeoutMs).toBe(300)
  expect(hung.cleaned.length).toBe(1)
})

test("the gemini folder holds an empty config and a link to the person's antigravity-cli, made once", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-gemini-'))
  try {
    const gemini = join(dir, 'gemini')
    await prepareGeminiDir(gemini, join(dir, 'person-cli'))
    await prepareGeminiDir(gemini, join(dir, 'person-cli'))
    expect(readdirSync(join(gemini, 'config'))).toEqual([])
    expect(readlinkSync(join(gemini, 'antigravity-cli'))).toBe(join(dir, 'person-cli'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
