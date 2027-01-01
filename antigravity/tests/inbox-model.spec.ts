import { afterEach, expect, jest, test } from 'bun:test'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TIMED_OUT_CODE } from '../../core/domain/gh'
import type { CallReport } from '../../core/runtime/session-host'
import { acpAsk, acpCheck, INBOX_MODEL, INBOX_THOUGHT_LEVEL, sweepCallFolders } from '../src/inbox-model'

const FAKE = join(import.meta.dir, 'fixtures', 'fake-acp.ts')
const KILL_GRACE_MS = 1_500
const KIND = { call: 'ledger', reads: 'reply', isRetry: false } as const

afterEach(() => {
  jest.useRealTimers()
})

async function call(mode: string, timeoutMs?: number, isCheck = false) {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-acp-'))
  const person = join(dir, 'person-cli')
  mkdirSync(join(person, 'plugin_data', 'inbox'), { recursive: true })
  writeFileSync(join(person, 'plugin_data', 'inbox', 'state.json'), '{}')
  const log = join(dir, 'acp.jsonl')
  const kills: { signal: unknown; ms: number }[] = []
  const helpers: number[] = []
  const config = {
    agy: 'agy',
    dir,
    personCliDir: person,
    env: { HC_TERMINAL_ID: 't31', FAKE_ACP_MODE: mode, FAKE_ACP_LOG: log },
    spawn: (args: string[], opts: { cwd: string; env: Record<string, string> }) => {
      const child = spawn(process.execPath, [FAKE, ...args], {
        ...opts,
        stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      }) as ChildProcessWithoutNullStreams
      child.on('message', (message: { helper: number }) => {
        if (message.helper) helpers.push(message.helper)
      })
      if (timeoutMs === undefined) return child
      if (!('advanceTimersByTime' in jest) || typeof jest.advanceTimersByTime !== 'function')
        throw new Error('This test needs Bun with timer control')
      const advance = jest.advanceTimersByTime.bind(jest)
      const start = Date.now()
      const kill = child.kill.bind(child)
      child.kill = signal => {
        kills.push({ signal, ms: Date.now() - start })
        return kill(signal)
      }
      child.on('message', message => {
        if (message === 'waiting') advance(timeoutMs)
        if (message === 'ignored') advance(KILL_GRACE_MS)
      })
      return child
    },
    timeoutMs,
  }
  const reports: CallReport[] = []
  if (timeoutMs !== undefined) jest.useFakeTimers()
  try {
    const answer = isCheck
      ? await acpCheck(config)('the system text', r => reports.push(r))
      : await acpAsk(config)('the prompt', 'the system text', KIND, r => reports.push(r))
    const received = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
    const agentName = String(received[0]?.argv?.[2])
    const agentPath = join(dir, 'model', 'work', '.agents', 'agents', agentName, 'agent.md')
    const agent = existsSync(agentPath) ? readFileSync(agentPath, 'utf8') : null
    const left = readdirSync(join(dir, 'model', 'calls'))
    const personData = readdirSync(join(person, 'plugin_data', 'inbox'))

    return { answer, reports, received, left, personData, person, agent, kills }
  } finally {
    if (timeoutMs !== undefined) jest.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
    for (const helper of helpers) process.kill(helper)
  }
}

test("a call runs a custom agent whose text is the system text in an agy folder of its own that links only the person's sign-in, asks for the model and the low thinking level, rejects every permission and deletes the folder", async () => {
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
    folder: {
      config: [],
      data: ['antigravity-oauth-token'],
      signIn: join(r.person, 'antigravity-oauth-token'),
      mode: '700',
    },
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
  expect(messages.filter(m => m.method === 'session/set_config_option').map(m => m.params)).toEqual([
    { sessionId: 'fake-session', configId: 'model', value: INBOX_MODEL },
    { sessionId: 'fake-session', configId: 'thought_level', value: INBOX_THOUGHT_LEVEL },
  ])
  expect(byMethod('session/prompt').prompt).toEqual([{ type: 'text', text: 'the prompt' }])
  expect(messages.find(m => m.id === 'perm-1').result).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } })
  expect(r.left).toEqual([])
  expect(r.personData).toEqual(['state.json'])
})

test('a check opens a session and sets the model and thinking level as a call does, sends no prompt, returns what agy says the session runs on and deletes its folder', async () => {
  const r = await call('answer', undefined, true)
  expect(r.answer).toEqual({ model: INBOX_MODEL, thoughtLevel: INBOX_THOUGHT_LEVEL })
  expect(r.reports).toEqual([])
  const [start, ...messages] = r.received
  expect(start.argv.slice(0, 2)).toEqual(['acp', '--agent'])
  expect(start.folder.data).toEqual(['antigravity-oauth-token'])
  expect(messages.map(m => m.method)).toEqual([
    'initialize',
    'session/new',
    'session/set_config_option',
    'session/set_config_option',
  ])
  expect(r.agent).toContain('the system text')
  expect(r.left).toEqual([])
  const refused = await call('sign-in', undefined, true)
  expect(refused.answer).toBeNull()
  expect(refused.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/new: Authentication required', cause: 'sign-in' },
  ])
})

test('a call and a check go on at the level agy runs when it refuses the low thinking level', async () => {
  const call_ = await call('refuses-thought-level')
  expect([call_.answer, call_.reports]).toEqual([
    'NEW: decide | 1 | Use Node or Python? | Node / Python | Node',
    [{ model: INBOX_MODEL }],
  ])
  const check = await call('refuses-thought-level', undefined, true)
  expect([check.answer, check.reports]).toEqual([{ model: INBOX_MODEL, thoughtLevel: 'high' }, []])
})

test('a refused sign-in reports the sign-in cause', async () => {
  const r = await call('sign-in')
  expect(r.answer).toBeNull()
  expect(r.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/new: Authentication required', cause: 'sign-in' },
  ])
  expect(r.left).toEqual([])
})

test("an error answer and an empty reply report their causes, and still delete the call's folder", async () => {
  const failed = await call('error')
  expect(failed.reports).toEqual([
    { model: INBOX_MODEL, error: 'agy acp session/prompt: model overloaded', cause: 'error' },
  ])
  expect(failed.left).toEqual([])
  const empty = await call('empty')
  expect(empty.reports).toEqual([{ model: INBOX_MODEL, cause: 'no-reply' }])
  expect(empty.left).toEqual([])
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
  expect(crashed.left).toEqual([])
  const hung = await call('hang', 300)
  expect(hung.reports[0]?.cause).toBe('process')
  expect(hung.reports[0]?.process?.code).toBe(TIMED_OUT_CODE)
  expect(hung.reports[0]?.process?.timeoutMs).toBe(300)
  expect(hung.kills).toEqual([{ signal: 'SIGTERM', ms: 300 }])
  expect(hung.left).toEqual([])
  const unkillable = await call('ignores-sigterm', 300)
  expect(unkillable.reports[0]?.process?.code).toBe(TIMED_OUT_CODE)
  expect(unkillable.kills).toEqual([
    { signal: 'SIGTERM', ms: 300 },
    { signal: 'SIGKILL', ms: 300 + KILL_GRACE_MS },
  ])
  expect(unkillable.left).toEqual([])
})

test('a call ends with its answer when a helper that agy started keeps running and holds its output', async () => {
  const r = await call('leaves-helper')
  expect(r.answer).toBe('NEW: decide | 1 | Use Node or Python? | Node / Python | Node')
  expect(r.reports).toEqual([{ model: INBOX_MODEL }])
  expect(r.left).toEqual([])
})

test("the start deletes the folders of calls whose process ended, and an earlier build's shared folder and list, and makes the model folder private", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-sweep-'))
  try {
    const calls = join(dir, 'model', 'calls')
    mkdirSync(join(calls, '4242-ended', 'antigravity-cli', 'annotations'), { recursive: true })
    mkdirSync(join(calls, '5151-running', 'antigravity-cli'), { recursive: true })
    mkdirSync(join(dir, 'model', 'gemini', 'antigravity-cli', 'annotations'), { recursive: true })
    mkdirSync(join(dir, 'model', 'work'))
    writeFileSync(join(dir, 'model-conversations.json'), '[]')
    chmodSync(join(dir, 'model'), 0o755)
    await sweepCallFolders(dir, pid => pid === 5151)
    expect(readdirSync(calls)).toEqual(['5151-running'])
    expect(readdirSync(join(dir, 'model')).sort()).toEqual(['calls', 'work'])
    expect(existsSync(join(dir, 'model-conversations.json'))).toBe(false)
    expect((statSync(join(dir, 'model')).mode & 0o777).toString(8)).toBe('700')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
