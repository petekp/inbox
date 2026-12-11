import { spawn as nodeSpawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { TIMED_OUT_CODE, UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { Ask, CallReport } from '../../core/runtime/session-host'
import type { ProcessFailure } from '../../types'

/** The model the inbox asks agy for. agy does not say which model answered. */
export const INBOX_MODEL = 'claude-sonnet-5-5'

export const CALL_TIMEOUT_MS = 120_000
const EXIT_GRACE_MS = 1500
const STDERR_KEPT = 2000

/** ACP's error code for a call that needs a sign-in. */
const AUTH_REQUIRED_CODE = -32000

const SIGN_IN_REFUSED = /authentication required|not signed in|sign in required|not logged in|unauthenticated/i

type SpawnAcp = (args: string[], opts: { cwd: string; env: Record<string, string> }) => ChildProcessWithoutNullStreams

/** A conversation an inbox model call saved in its own agy folder, and the pid of the `agy acp` that saved it. */
export type ModelConversation = { id: string; pid: number }

type AcpConfig = {
  /** The agy program. */
  agy: string
  /** The folder `--gemini-dir` names, as `prepareGeminiDir` makes it. */
  geminiDir: string
  /** The `antigravity-cli` folder in `geminiDir`, where every call saves a conversation. */
  cliDir: string
  /** A folder the call runs in, which holds only the inbox model's agent files, so no workspace rules apply. */
  workDir: string
  env: Readonly<Record<string, string | undefined>>
  /** Keeps the conversations a call saved until it deletes them, so a call cut off by a quit is swept at the next start. */
  conversations: { saved(c: ModelConversation): Promise<void>; deleted(id: string): Promise<void> }
  spawn?: SpawnAcp
  timeoutMs?: number
}

/** The file in agy's data folder that holds the sign-in. */
const SIGN_IN_FILE = 'antigravity-oauth-token'

/** The data folder a call's agy uses inside the folder `--gemini-dir` names. */
export const callCliDir = (geminiDir: string) => join(geminiDir, 'antigravity-cli')

/**
 * Makes the folder `agy acp --gemini-dir` reads: an empty `config`, so none of the person's plugins, skills or hooks
 * load, and a data folder of the call's own that links only the person's sign-in file. agy deletes the `plugin_data`
 * folder of every plugin its `config` does not install, so a link to the person's whole data folder would delete every
 * plugin's data, the inbox's own included. The link is made again before each call, since a sign-in refresh may
 * replace it with a file.
 */
export async function prepareGeminiDir(geminiDir: string, personCliDir: string): Promise<void> {
  const cliDir = callCliDir(geminiDir)
  await mkdir(join(geminiDir, 'config'), { recursive: true })
  const isLinkedFolder = await lstat(cliDir).then(
    s => s.isSymbolicLink(),
    () => false,
  )
  // Another call may have replaced the link first.
  if (isLinkedFolder)
    await unlink(cliDir).catch((err: NodeJS.ErrnoException) => {
      const isReplaced = err.code === 'ENOENT' || err.code === 'EPERM' || err.code === 'EISDIR'
      if (!isReplaced) throw err
    })
  await mkdir(cliDir, { recursive: true })
  const link = join(cliDir, SIGN_IN_FILE)
  const temporary = `${link}.${process.pid}-${Math.random().toString(36).slice(2)}.tmp`
  await symlink(join(personCliDir, SIGN_IN_FILE), temporary)
  await rename(temporary, link)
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
  await mkdir(folder, { recursive: true })
  const temporary = join(folder, `agent.md.${process.pid}-${Math.random().toString(36).slice(2)}.tmp`)
  await writeFile(temporary, text)
  await rename(temporary, join(folder, 'agent.md'))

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

/**
 * Calls the inbox model through `agy acp`, one process and one conversation per call, which it deletes afterward. The
 * system text reaches the model as a custom agent's text, which replaces agy's agent prompt. agy still offers its
 * `manage_task` tool, and the call rejects every permission it asks for.
 */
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
    const agent = await inboxAgent(config.workDir, system)
    const args = ['acp', '--agent', agent, '--gemini-dir', config.geminiDir, '--disable-telemetry']
    const child = spawn(args, { cwd: config.workDir, env })
    // A call that ends early closes its stdin, and a write after that fails with EPIPE, which the exit already reports.
    child.stdin.on('error', () => undefined)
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
      const made = await step('session/new', { cwd: config.workDir, mcpServers: [] })
      if ('kind' in made) return failedProcess(made)
      if (made.error) return failedCall('session/new', made.error)
      const id = made.result?.sessionId
      if (typeof id !== 'string') return failedCall('session/new', { message: 'no sessionId' })
      sessionId = id
      if (child.pid !== undefined) await config.conversations.saved({ id, pid: child.pid })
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
      await cleanUp(config, child.pid, sessionId).catch(() => undefined)
    }
  }
}

/** Deletes what one call saved: its conversation, or its log when agy made no conversation. */
async function cleanUp(config: AcpConfig, pid: number | undefined, sessionId: string | null): Promise<void> {
  if (pid === undefined) return
  if (sessionId === null) return deleteCallLog(config.cliDir, pid)
  await deleteConversation(config.cliDir, { id: sessionId, pid })
  await config.conversations.deleted(sessionId)
}

/** Deletes the log `agy acp` wrote for one call, which names its conversation. */
async function deleteCallLog(cliDir: string, pid: number): Promise<void> {
  const logs = await readdir(join(cliDir, 'log')).catch(() => [])
  const isCallLog = (name: string) => name.startsWith('acp-server-') && name.endsWith(`-${pid}.log`)
  await Promise.all(logs.filter(isCallLog).map(name => rm(join(cliDir, 'log', name), { force: true })))
}

/** Deletes a conversation an inbox model call saved in its own data folder, by its files and its call's log. */
async function deleteConversation(cliDir: string, c: ModelConversation): Promise<void> {
  const isPlainId = /^[\w-]+$/.test(c.id)
  if (!isPlainId) return
  await rm(join(cliDir, 'brain', c.id), { recursive: true, force: true })
  await rm(join(cliDir, 'conversations', `${c.id}.db`), { force: true })
  await deleteCallLog(cliDir, c.pid)
}

/**
 * Deletes the conversations calls saved and never deleted, as when a quit cut them off, skipping a call whose `agy acp`
 * still runs. Returns the conversations it kept.
 */
export async function sweepConversations(
  cliDir: string,
  saved: readonly ModelConversation[],
  isRunning: (pid: number) => boolean,
): Promise<ModelConversation[]> {
  const kept: ModelConversation[] = []
  for (const c of saved) {
    if (isRunning(c.pid)) kept.push(c)
    else await deleteConversation(cliDir, c)
  }

  return kept
}
