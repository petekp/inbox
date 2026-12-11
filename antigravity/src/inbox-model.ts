import { spawn as nodeSpawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'

import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import type { Ask, CallReport } from '../../core/runtime/session-host'
import type { ProcessFailure } from '../../types'

/** The model the inbox asks agy for. agy does not say which model answered. */
export const INBOX_MODEL = 'claude-sonnet-5-5'

const CALL_TIMEOUT_MS = 120_000
const EXIT_GRACE_MS = 1500
const CLEAN_TIMEOUT_MS = 15_000
const STDERR_KEPT = 2000

/** ACP's error code for a call that needs a sign-in. */
const AUTH_REQUIRED_CODE = -32000

const SIGN_IN_REFUSED = /authentication required|not signed in|sign in required|not logged in|unauthenticated/i

type SpawnAcp = (args: string[], opts: { cwd: string; env: Record<string, string> }) => ChildProcessWithoutNullStreams

type AcpConfig = {
  /** The agy program. */
  agy: string
  /** The folder `--gemini-dir` names, as `prepareGeminiDir` makes it. */
  geminiDir: string
  /** The person's `~/.gemini/antigravity-cli`, where every call saves a conversation. */
  cliDir: string
  /** An empty folder the call runs in, so no workspace rules apply. */
  workDir: string
  env: Readonly<Record<string, string | undefined>>
  run: Run
  spawn?: SpawnAcp
  timeoutMs?: number
}

/**
 * Makes the folder `agy acp --gemini-dir` reads: an empty `config`, so none of the person's plugins, skills or hooks
 * load, and a link to their `antigravity-cli`, which holds their sign-in.
 */
export async function prepareGeminiDir(geminiDir: string, cliDir: string): Promise<void> {
  await mkdir(join(geminiDir, 'config'), { recursive: true })
  await symlink(cliDir, join(geminiDir, 'antigravity-cli')).catch((err: { code?: string }) => {
    if (err.code !== 'EEXIST') throw err
  })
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

/** Calls the inbox model through `agy acp`, one process and one conversation per call, which it deletes afterward. */
export function acpAsk(config: AcpConfig): Ask {
  const spawn: SpawnAcp = config.spawn ?? ((args, opts) => nodeSpawn(config.agy, args, opts))
  const timeoutMs = config.timeoutMs ?? CALL_TIMEOUT_MS
  const env = Object.fromEntries(
    Object.entries({ ...config.env, AGY_CLI_OSC7501: 'off', HC_TERMINAL_ID: undefined }).filter(
      (e): e is [string, string] => e[1] !== undefined,
    ),
  )

  return async (prompt, system, _kind, report) => {
    const tell = (r: Omit<CallReport, 'model'>) => report?.({ model: INBOX_MODEL, ...r })
    const child = spawn(['acp', '--gemini-dir', config.geminiDir, '--disable-telemetry'], { cwd: config.workDir, env })
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_KEPT)
    })
    let isTimedOut = false
    const ended = new Promise<Ended>(resolve => {
      child.on('error', (err: { code?: string }) =>
        resolve({ kind: 'ended', code: UNSTARTABLE_CODE, signal: null, errorCode: err.code ?? null }),
      )
      child.on('close', (code, signal) =>
        resolve({
          kind: 'ended',
          code: isTimedOut ? TIMED_OUT_CODE : (code ?? UNSTARTABLE_CODE),
          signal,
          errorCode: null,
        }),
      )
    })
    const timer = setTimeout(() => {
      isTimedOut = true
      child.kill('SIGTERM')
    }, timeoutMs)
    const rpc = connect(child)
    let sessionId: string | null = null
    const step = (method: string, params: Record<string, unknown>) => Promise.race([rpc.request(method, params), ended])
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
    try {
      const init = await step('initialize', { protocolVersion: 1, clientCapabilities: {} })
      if ('kind' in init) return failedProcess(init)
      if (init.error) return failedCall('initialize', init.error)
      const meta = { antigravity: { systemPrompt: { append: system } } }
      const made = await step('session/new', { cwd: config.workDir, mcpServers: [], _meta: meta })
      if ('kind' in made) return failedProcess(made)
      if (made.error) return failedCall('session/new', made.error)
      const id = made.result?.sessionId
      if (typeof id !== 'string') return failedCall('session/new', { message: 'no sessionId' })
      sessionId = id
      const model = await step('session/set_config_option', { sessionId: id, configId: 'model', value: INBOX_MODEL })
      if ('kind' in model) return failedProcess(model)
      if (model.error) return failedCall('session/set_config_option', model.error)
      const asked = await step('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: prompt }] })
      if ('kind' in asked) return failedProcess(asked)
      if (asked.error) return failedCall('session/prompt', asked.error)
      const stopReason = asked.result?.stopReason
      if (stopReason !== 'end_turn') return failedCall('session/prompt', { message: `stopped: ${String(stopReason)}` })
      const text = rpc.reply()
      if (text.trim() === '') {
        tell({ cause: 'no-reply' })
        return null
      }
      tell({})
      return text
    } finally {
      clearTimeout(timer)
      child.stdin.end()
      const exitWait = setTimeout(() => child.kill('SIGKILL'), EXIT_GRACE_MS)
      await ended
      clearTimeout(exitWait)
      if (sessionId !== null) await cleanConversation(config, sessionId)
    }
  }
}

/**
 * Deletes the conversation a call saved in the person's history. `agy conversations clean` leaves its brain folder,
 * so that goes too.
 */
async function cleanConversation(config: AcpConfig, sessionId: string): Promise<void> {
  const isPlainId = /^[\w-]+$/.test(sessionId)
  if (!isPlainId) return
  await config
    .run([config.agy, 'conversations', 'clean', '--yes', sessionId], {
      cwd: config.workDir,
      timeoutMs: CLEAN_TIMEOUT_MS,
    })
    .catch(() => null)
  await rm(join(config.cliDir, 'brain', sessionId), { recursive: true, force: true })
  await rm(join(config.cliDir, 'conversations', `${sessionId}.db`), { force: true })
}
