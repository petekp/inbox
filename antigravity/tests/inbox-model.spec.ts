import { expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TIMED_OUT_CODE } from '../../core/domain/gh'
import type { CallReport } from '../../core/runtime/session-host'
import { acpAsk, INBOX_MODEL, prepareGeminiDir, sweepConversations } from '../src/inbox-model'

const FAKE = join(import.meta.dir, 'fixtures', 'fake-acp.ts')
const KIND = { call: 'ledger', reads: 'reply', isRetry: false } as const

const OTHERS = ['brain/other-session', 'conversations/other-session.db', 'log/acp-server-20261209-1.log']

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(path => path.split('/').length === 2)
    .sort()
}

function callFolder(dir: string): string {
  const cliDir = join(dir, 'antigravity-cli')
  mkdirSync(join(cliDir, 'brain', 'other-session'), { recursive: true })
  mkdirSync(join(cliDir, 'conversations'), { recursive: true })
  mkdirSync(join(cliDir, 'log'), { recursive: true })
  writeFileSync(join(cliDir, 'conversations', 'other-session.db'), '')
  writeFileSync(join(cliDir, 'log', 'acp-server-20261209-1.log'), '')
  return cliDir
}

async function call(mode: string, timeoutMs?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-acp-'))
  const cliDir = callFolder(dir)
  const log = join(dir, 'acp.jsonl')
  const conversations: unknown[] = []
  const ask = acpAsk({
    agy: 'agy',
    geminiDir: join(dir, 'gemini'),
    cliDir,
    workDir: dir,
    env: { HC_TERMINAL_ID: 't31', FAKE_ACP_MODE: mode, FAKE_ACP_LOG: log, FAKE_ACP_CLI: cliDir },
    conversations: {
      saved: async c => {
        conversations.push({ saved: c, isOnDisk: existsSync(join(cliDir, 'conversations', `${c.id}.db`)) })
      },
      deleted: async id => {
        conversations.push({ deleted: id })
      },
    },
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
    const agentName = String(received[0]?.argv?.[2])
    const agentPath = join(dir, '.agents', 'agents', agentName, 'agent.md')
    const agent = existsSync(agentPath) ? readFileSync(agentPath, 'utf8') : null

    return { answer, reports, received, conversations, left: filesIn(cliDir), agent }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const SAVED_AND_DELETED = [
  { saved: { id: 'fake-session', pid: expect.any(Number) }, isOnDisk: true },
  { deleted: 'fake-session' },
]

test('a call runs a custom agent whose text is the system text, asks for the model, rejects every permission and deletes its conversation files', async () => {
  const r = await call('answer')
  expect(r.answer).toBe('NEW: decide | 1 | Use Node or Python? | Node / Python | Node')
  expect(r.reports).toEqual([{ model: INBOX_MODEL }])
  const [start, ...messages] = r.received
  expect(start).toEqual({
    argv: [
      'acp',
      '--agent',
      expect.stringMatching(/^inbox-model-[0-9a-f]{12}$/),
      '--gemini-dir',
      expect.any(String),
      '--disable-telemetry',
    ],
    osc: 'off',
    terminal: null,
  })
  const byMethod = (method: string) => messages.find(m => m.method === method)?.params
  expect(byMethod('session/new')._meta).toBeUndefined()
  expect(r.agent?.split('\n')).toEqual([
    '---',
    `name: ${start.argv[2]}`,
    'description: The inbox model, which answers in plain text with no tools.',
    'mainAgent: true',
    'subagent: false',
    'excludeDefaultComponents: true',
    'inheritMcp: false',
    'tools: []',
    '---',
    '# Inbox model',
    'the system text',
    '',
  ])
  expect(byMethod('session/set_config_option')).toEqual({
    sessionId: 'fake-session',
    configId: 'model',
    value: INBOX_MODEL,
  })
  expect(byMethod('session/prompt').prompt).toEqual([{ type: 'text', text: 'the prompt' }])
  expect(messages.find(m => m.id === 'perm-1').result).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } })
  expect(r.conversations).toEqual(SAVED_AND_DELETED)
  expect(r.left).toEqual(OTHERS)
})

test('a refused sign-in reports the sign-in cause', async () => {
  const r = await call('sign-in')
  expect(r.answer).toBeNull()
  expect(r.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/new: Authentication required', cause: 'sign-in' },
  ])
  expect(r.conversations).toEqual([])
  expect(r.left).toEqual(OTHERS)
})

test('an error answer and an empty reply report their causes, and still delete the conversation', async () => {
  const failed = await call('error')
  expect(failed.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/prompt: model overloaded', cause: 'error' },
  ])
  expect(failed.conversations).toEqual(SAVED_AND_DELETED)
  expect(failed.left).toEqual(OTHERS)
  const empty = await call('empty')
  expect(empty.reports).toEqual([{ model: INBOX_MODEL, cause: 'no-reply' }])
  expect(empty.left).toEqual(OTHERS)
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
  expect(crashed.conversations).toEqual(SAVED_AND_DELETED)
  expect(crashed.left).toEqual(OTHERS)
  const hung = await call('hang', 300)
  expect(hung.reports[0]?.cause).toBe('process')
  expect(hung.reports[0]?.process?.code).toBe(TIMED_OUT_CODE)
  expect(hung.reports[0]?.process?.timeoutMs).toBe(300)
  expect(hung.left).toEqual(OTHERS)
})

test("the gemini folder holds an empty config and its own data folder that links only the person's sign-in", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-gemini-'))
  try {
    const gemini = join(dir, 'gemini')
    const person = join(dir, 'person-cli')
    mkdirSync(join(person, 'plugin_data', 'inbox'), { recursive: true })
    writeFileSync(join(person, 'plugin_data', 'inbox', 'state.json'), '{}')
    mkdirSync(gemini)
    symlinkSync(person, join(gemini, 'antigravity-cli'))
    await prepareGeminiDir(gemini, person)
    await prepareGeminiDir(gemini, person)
    expect(readdirSync(join(gemini, 'config'))).toEqual([])
    expect(lstatSync(join(gemini, 'antigravity-cli')).isDirectory()).toBe(true)
    expect(readdirSync(join(gemini, 'antigravity-cli'))).toEqual(['antigravity-oauth-token'])
    expect(readlinkSync(join(gemini, 'antigravity-cli', 'antigravity-oauth-token'))).toBe(
      join(person, 'antigravity-oauth-token'),
    )
    expect(readdirSync(join(person, 'plugin_data', 'inbox'))).toEqual(['state.json'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the conversations a quit left saved are deleted at the next start, and a running call keeps its own', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-sweep-'))
  try {
    const cliDir = callFolder(dir)
    mkdirSync(join(cliDir, 'brain', 'left-session'), { recursive: true })
    writeFileSync(join(cliDir, 'brain', 'left-session', 'plan.md'), '')
    writeFileSync(join(cliDir, 'conversations', 'left-session.db'), '')
    writeFileSync(join(cliDir, 'log', 'acp-server-20261210-4242.log'), '')
    mkdirSync(join(cliDir, 'brain', 'running-call'), { recursive: true })
    const kept = await sweepConversations(
      cliDir,
      [
        { id: 'left-session', pid: 4242 },
        { id: '../escape', pid: 1 },
        { id: 'running-call', pid: 5151 },
      ],
      pid => pid === 5151,
    )
    expect(kept).toEqual([{ id: 'running-call', pid: 5151 }])
    expect(filesIn(cliDir)).toEqual([...OTHERS, join('brain', 'running-call')].sort())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
