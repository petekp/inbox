import { spawn as nodeSpawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../../core/domain/gh'
import { sliceTail } from '../../core/domain/text'
import type { Ask, CallReport } from '../../core/runtime/session-host'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import type { ProcessFailure } from '../../types'
import { CALL_TIMEOUT_MS } from './call-timeout'
import { SIGN_IN_FILE } from './data-dir'

/** The model the inbox asks agy for. agy does not say which model answered. */
export const INBOX_MODEL = 'claude-sonnet-5-5'

/** The thinking level the inbox asks agy for, to match the low effort the other hosts ask their inbox model for. */
export const INBOX_THOUGHT_LEVEL = 'low'

const EXIT_GRACE_MS = 1500
/** How long a process that exited may leave its output open, as when a helper it started still holds it. */
const OUTPUT_GRACE_MS = 500
const STDERR_KEPT = 2000

/** ACP's error code for a call that needs a sign-in. */
const AUTH_REQUIRED_CODE = -32000

const SIGN_IN_REFUSED = /authentication required|not signed in|sign in required|not logged in|unauthenticated/i

type SpawnAcp = (args: string[], opts: { cwd: string; env: Record<string, string> }) => ChildProcessWithoutNullStreams

type AcpConfig = {
  /** The agy program. */
  agy: string
  /** The plugin's data folder, which holds the inbox model's folders. */
  dir: string
  /** The person's agy data folder, which holds their sign-in. */
  personCliDir: string
  env: Readonly<Record<string, string | undefined>>
  spawn?: SpawnAcp
  timeoutMs?: number
}

const modelFolder = (dir: string) => join(dir, 'model')
const callsFolder = (dir: string) => join(modelFolder(dir), 'calls')

/**
 * Makes one call's folder for `agy acp --gemini-dir`: an empty `config`, so none of the person's plugins, skills or
 * hooks load, and a data folder that links only the person's sign-in file. agy deletes the `plugin_data` folder of every
 * plugin its `config` does not install (google-antigravity/antigravity-cli#2482), so a link to the person's whole data
 * folder would delete every plugin's data, the inbox's own included. agy saves the call's conversation, summaries and
 * logs in the folder, so deleting it deletes them all. Its name starts with the pid of the process that made it.
 */
async function prepareCallFolder(folder: string, personCliDir: string): Promise<void> {
  const cliDir = join(folder, 'antigravity-cli')
  await mkdir(join(folder, 'config'), { recursive: true, mode: 0o700 })
  await mkdir(cliDir, { mode: 0o700 })
  await symlink(join(personCliDir, SIGN_IN_FILE), join(cliDir, SIGN_IN_FILE))
}

/**
 * Writes the custom agent whose text replaces agy's own agent prompt, and returns its name. Its frontmatter drops agy's
 * default components, MCP servers and tools. The name holds a hash of the system text, so each system text has one
 * file, and calls running at once never write the same file with different text.
 */
async function inboxAgent(workDir: string, system: string): Promise<string> {
  const name = `inbox-model-${createHash('sha256').update(system).digest('hex').slice(0, 12)}`
  const folder = join(workDir, '.agents', 'agents', name)
  const text = [
    '---',
    `name: ${name}`,
    'description: The inbox model, which answers in plain text with no tools.',
    'mainAgent: true',
    'subagent: false',
    'excludeDefaultComponents: true',
    'inheritMcp: false',
    'tools: []',
    '---',
    '# Inbox model',
    system,
    '',
  ].join('\n')
  await atomicWritePrivateFile(join(folder, 'agent.md'), text)

  return name
}

type RpcError = { code?: unknown; message?: unknown }
type RpcAnswer = { result?: Record<string, unknown>; error?: RpcError }
type Ended = { kind: 'ended'; code: number; signal: string | null; errorCode: string | null }

const messageOf = (e: RpcError) => (typeof e.message === 'string' ? e.message : JSON.stringify(e))

/** A JSON-RPC connection over the child's stdio, one message per line, that answers agy's own requests. */
function connect(child: ChildProcessWithoutNullStreams) {
  let buffer = ''
  let lastId = 0
  let reply = ''
  const pending = new Map<number, (a: RpcAnswer) => void>()
  const send = (m: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`)
  const handle = (line: string) => {
    let m: Record<string, any>
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    const isAnswer = m.method === undefined && typeof m.id === 'number'
    if (isAnswer) pending.get(m.id)?.({ result: m.result, error: m.error })
    else if (m.method === 'session/request_permission' && m.id !== undefined) {
      const options: { optionId?: unknown; kind?: unknown }[] = m.params?.options ?? []
      const reject = options.find(o => typeof o.kind === 'string' && o.kind.startsWith('reject'))
      send({
        id: m.id,
        result: { outcome: reject ? { outcome: 'selected', optionId: reject.optionId } : { outcome: 'cancelled' } },
      })
    } else if (m.method !== undefined && m.id !== undefined)
      send({ id: m.id, error: { code: -32601, message: 'not supported' } })
    else if (m.method === 'session/update' && m.params?.update?.sessionUpdate === 'agent_message_chunk') {
      const text = m.params.update.content?.text
      if (typeof text === 'string') reply += text
    }
  }
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      handle(buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
    }
  })

  return {
    request: (method: string, params: Record<string, unknown>) =>
      new Promise<RpcAnswer>(resolve => {
        const id = ++lastId
        pending.set(id, resolve)
        send({ id, method, params })
      }),
    reply: () => reply,
  }
}

/** What agy says a session runs on once the inbox's model is set, from the answer's `configOptions`. Null where it says nothing. */
export type AcpSettings = { model: string | null; thoughtLevel: string | null }

function settingsOf(answer: Record<string, unknown>): AcpSettings {
  const options: { id?: unknown; currentValue?: unknown }[] = Array.isArray(answer.configOptions)
    ? answer.configOptions
    : []
  const current = (id: string) => {
    const value = options.find(o => o?.id === id)?.currentValue
    return typeof value === 'string' ? value : null
  }

  return { model: current('model'), thoughtLevel: current('thought_level') }
}

type Step = (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown> | null>
type OpenSession = {
  id: string
  settings: AcpSettings
  step: Step
  reply: () => string
  failedCall: (method: string, message: string) => null
}

/**
 * Starts `agy acp` with a custom agent whose text is `system`, opens a session, sets the inbox's model and, when agy
 * offers one, its thinking level, then hands the session to `use`. A refused thinking level leaves the session at
 * agy's own level. One process and one agy data folder per call, which it deletes afterward. `tell` hears why a step failed, and the result is then null.
 */
async function inAcpSession<T>(
  config: AcpConfig,
  system: string,
  tell: (r: Omit<CallReport, 'model'>) => void,
  use: (session: OpenSession) => Promise<T | null>,
): Promise<T | null> {
  const spawn: SpawnAcp = config.spawn ?? ((args, opts) => nodeSpawn(config.agy, args, opts))
  const timeoutMs = config.timeoutMs ?? CALL_TIMEOUT_MS
  const workDir = join(modelFolder(config.dir), 'work')
  const env = Object.fromEntries(
    Object.entries({ ...config.env, AGY_CLI_OSC7501: 'off', HC_TERMINAL_ID: undefined }).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  )
  const agent = await inboxAgent(workDir, system)
  const calls = callsFolder(config.dir)
  const geminiDir = join(calls, `${process.pid}-${randomUUID()}`)
  await mkdir(calls, { recursive: true, mode: 0o700 })
  await mkdir(geminiDir, { mode: 0o700 })
  try {
    await prepareCallFolder(geminiDir, config.personCliDir)
    return await runSession()
  } finally {
    await rm(geminiDir, { recursive: true, force: true }).catch(() => undefined)
  }

  async function runSession(): Promise<T | null> {
    const args = ['acp', '--agent', agent, '--gemini-dir', geminiDir, '--disable-telemetry']
    const child = spawn(args, { cwd: workDir, env })
    // A call that ends early closes its stdin, and a write after that fails with EPIPE, which the exit already reports.
    child.stdin.on('error', () => undefined)
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = sliceTail(stderr + chunk, STDERR_KEPT)
    })
    let isTimedOut = false
    const ended = new Promise<Ended>(resolve => {
      child.on('error', (err: { code?: string }) =>
        resolve({ kind: 'ended', code: UNSTARTABLE_CODE, signal: null, errorCode: err.code ?? null }),
      )
      child.on('exit', (code, signal) => {
        clearTimeout(timer)
        const exitCode = isTimedOut ? TIMED_OUT_CODE : (code ?? UNSTARTABLE_CODE)
        const closeOutput = setTimeout(() => {
          child.stdout.destroy()
          child.stderr.destroy()
        }, OUTPUT_GRACE_MS)
        child.on('close', () => {
          clearTimeout(closeOutput)
          resolve({ kind: 'ended', code: exitCode, signal, errorCode: null })
        })
      })
    })
    let forceKill: ReturnType<typeof setTimeout> | undefined
    const killHard = () => {
      forceKill ??= setTimeout(() => child.kill('SIGKILL'), EXIT_GRACE_MS)
    }
    void ended.then(() => clearTimeout(forceKill))
    const timer = setTimeout(() => {
      isTimedOut = true
      child.kill('SIGTERM')
      killHard()
    }, timeoutMs)
    const rpc = connect(child)
    const failedProcess = (e: Ended): null => {
      const process: ProcessFailure = {
        cli: config.agy,
        code: e.code,
        stderr: stderr.trim(),
        signal: isTimedOut ? null : e.signal,
        errorCode: e.errorCode,
        timeoutMs: isTimedOut ? timeoutMs : null,
      }
      const how = isTimedOut ? `timed out after ${timeoutMs / 1000} s` : `ended with ${e.signal ?? `exit ${e.code}`}`
      const isSignIn = !isTimedOut && SIGN_IN_REFUSED.test(stderr)
      tell({
        error: `agy acp ${how}${process.stderr ? `: ${process.stderr}` : ''}`,
        cause: isSignIn ? 'sign-in' : 'process',
        process,
      })
      return null
    }
    const failedCall = (method: string, e: RpcError): null => {
      const isSignIn = e.code === AUTH_REQUIRED_CODE || SIGN_IN_REFUSED.test(messageOf(e))
      tell({ error: `agy acp ${method}: ${messageOf(e)}`, cause: isSignIn ? 'sign-in' : 'error' })
      return null
    }
    const step: Step = async (method, params) => {
      const answer = await Promise.race([rpc.request(method, params), ended])
      if ('kind' in answer) return failedProcess(answer)
      if (answer.error) return failedCall(method, answer.error)
      return typeof answer.result === 'object' && answer.result !== null ? answer.result : {}
    }
    try {
      if ((await step('initialize', { protocolVersion: 1, clientCapabilities: {} })) === null) return null
      const made = await step('session/new', { cwd: workDir, mcpServers: [] })
      if (made === null) return null
      const id = made.sessionId
      if (typeof id !== 'string') return failedCall('session/new', { message: 'no sessionId' })
      const set = await step('session/set_config_option', { sessionId: id, configId: 'model', value: INBOX_MODEL })
      if (set === null) return null
      const isOtherThoughtLevel = ![null, INBOX_THOUGHT_LEVEL].includes(settingsOf(set).thoughtLevel)
      const leveling = isOtherThoughtLevel
        ? await Promise.race([
            rpc.request('session/set_config_option', {
              sessionId: id,
              configId: 'thought_level',
              value: INBOX_THOUGHT_LEVEL,
            }),
            ended,
          ])
        : null
      if (leveling !== null && 'kind' in leveling) return failedProcess(leveling)
      const leveled = leveling?.result && !leveling.error ? leveling.result : set

      return await use({
        id,
        settings: settingsOf(leveled),
        step,
        reply: rpc.reply,
        failedCall: (method, message) => failedCall(method, { message }),
      })
    } finally {
      clearTimeout(timer)
      child.stdin.end()
      killHard()
      await ended
      clearTimeout(forceKill)
    }
  }
}

/**
 * Calls the inbox model through `agy acp`. The system text reaches the model as a custom agent's text, which replaces
 * agy's agent prompt. agy still offers its `manage_task` tool, and the call rejects every permission it asks for.
 */
export function acpAsk(config: AcpConfig): Ask {
  return async (prompt, system, _kind, report) => {
    const tell = (r: Omit<CallReport, 'model'>) => report?.({ model: INBOX_MODEL, ...r })

    return inAcpSession(config, system, tell, async ({ id, step, reply, failedCall }) => {
      const asked = await step('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: prompt }] })
      if (asked === null) return null
      const stopReason = asked.stopReason
      if (stopReason !== 'end_turn') return failedCall('session/prompt', `stopped: ${String(stopReason)}`)
      const text = reply()
      if (text.trim() === '') {
        tell({ cause: 'no-reply' })
        return null
      }
      tell({})
      return text
    })
  }
}

/**
 * Opens a session as `acpAsk` does and sets the model, but sends no prompt, so the model never runs. Returns what agy
 * says the session runs on, or null when it could not open one, after `report` heard why.
 */
export function acpCheck(
  config: AcpConfig,
): (system: string, report?: (r: CallReport) => void) => Promise<AcpSettings | null> {
  return (system, report) =>
    inAcpSession(
      config,
      system,
      r => report?.({ model: INBOX_MODEL, ...r }),
      async ({ settings }) => settings,
    )
}

/**
 * Deletes the folders of calls whose process ended, as when a quit cut a call off, and the shared call folder and
 * conversation list an earlier build kept. The model folder becomes private, as an earlier build made it readable.
 */
export async function sweepCallFolders(dir: string, isRunning: (pid: number) => boolean): Promise<void> {
  await chmod(modelFolder(dir), 0o700).catch(() => undefined)
  const names = await readdir(callsFolder(dir)).catch(() => [])
  const isEnded = (name: string) => !isRunning(Number(name.split('-')[0]))
  const ended = names.filter(isEnded).map(name => join(callsFolder(dir), name))
  const earlier = [
    join(modelFolder(dir), 'gemini'),
    join(dir, 'model-conversations.json'),
    join(dir, 'model-conversations.json.lock'),
  ]
  await Promise.all([...ended, ...earlier].map(path => rm(path, { recursive: true, force: true })))
}
