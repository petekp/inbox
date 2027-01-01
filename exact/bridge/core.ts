import { resolve } from 'node:path'
import { runtimeRoot } from '../tools/paths'

export const appHome = resolve(runtimeRoot, 'app-home')
const coreSession = 'exact'
const coreSocket = resolve(runtimeRoot, 'core.sock')
export type CoreEndpoint = { source: 'demo' | 'herdr'; socket: string }
export const demoEndpoint: CoreEndpoint = { source: 'demo', socket: coreSocket }

export function coreEnvironment(endpoint: CoreEndpoint = demoEndpoint): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.HC_SESSION
  delete env.HC_SOCKET
  delete env.HERDR_PANE_ID
  delete env.HC_TERMINAL_ID
  delete env.HC_TERMINAL_SOCKET
  delete env.HC_SCOPE
  env.HC_SOCKET = endpoint.socket
  if (endpoint.source === 'demo') {
    env.HC_SESSION = coreSession
    env.XDG_STATE_HOME = resolve(runtimeRoot, 'core-state')
  }
  return env
}

/** Herdr had not answered in time. It may still run, as on a busy Mac, so this is no lost connection. */
export class SlowCoreError extends Error {
  constructor() {
    super('Herdr took too long to answer.')
    this.name = 'SlowCoreError'
  }
}

export type Terminal = {
  address: string
  parent?: string | null
  created_ms?: number
  name?: string
  title?: string
  state: string
  labels: Record<string, string>
  status?: { app?: string; state?: string }
  foreground?: { argv: string[] }
}

export function coreRequest(
  method: 'machine.list',
  params: object,
  endpoint: CoreEndpoint,
): Promise<{ machines: { id: string; name: string; state: string }[] }>
export function coreRequest(
  method: 'file.read',
  params: { on: string; path: string },
  endpoint: CoreEndpoint,
): Promise<{ text: string; first: number; last: number; lines: number }>
export function coreRequest(
  method: 'terminal.list',
  params?: object,
  endpoint?: CoreEndpoint,
): Promise<{ terminals: Terminal[] }>
export function coreRequest(
  method: 'terminal.get',
  params: { terminal: string },
  endpoint?: CoreEndpoint,
): Promise<Terminal>
export function coreRequest(
  method: 'terminal.label',
  params: { terminal: string; labels: Record<string, string> },
  endpoint?: CoreEndpoint,
): Promise<Terminal>
export function coreRequest(
  method: 'terminal.kill',
  params: { terminal: string },
  endpoint?: CoreEndpoint,
): Promise<unknown>
export async function coreRequest(
  method: string,
  params: object = {},
  endpoint: CoreEndpoint = demoEndpoint,
): Promise<unknown> {
  const child = Bun.spawn(['hc', 'connect'], {
    env: endpoint ? coreEnvironment(endpoint) : process.env,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let isSlow = false
  const stopSlow = () => {
    isSlow = true
    child.kill()
  }
  const timer = setTimeout(stopSlow, method === 'file.read' ? 3000 : 5000)
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n')
    child.stdin.end()
    const [stdout, stderr, code] = await Promise.all([
      limitedText(child.stdout, 8 * 1024 * 1024, () => child.kill()),
      limitedText(child.stderr, 64 * 1024, () => child.kill()),
      child.exited,
    ])
    if (isSlow) throw new SlowCoreError()
    if (code !== 0) throw new Error(stderr.trim() || 'Herdr Core did not answer.')
    for (const line of stdout.split('\n').filter(Boolean)) {
      const result = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } }
      if (result.id !== 1) continue
      if (result.error) throw new Error(result.error.message)
      if (result.result === undefined) throw new Error('Herdr Core returned no result.')
      return result.result
    }
    throw new Error('Herdr Core returned no reply.')
  } finally {
    if (child.exitCode === null) child.kill()
    clearTimeout(timer)
  }
}

const terminalReads = new Map<string, { at: number; result: Promise<Terminal[]> }>()

export function listTerminals(endpoint: CoreEndpoint, fresh = false): Promise<Terminal[]> {
  const key = JSON.stringify([endpoint.source, endpoint.socket])
  const cached = terminalReads.get(key)
  if (!fresh && cached && performance.now() - cached.at < 1000) return cached.result
  const result = coreRequest('terminal.list', {}, endpoint).then(r => r.terminals)
  const current = { at: performance.now(), result }
  terminalReads.set(key, current)
  const release = () => {
    if (terminalReads.get(key) === current) terminalReads.delete(key)
  }
  void result.then(() => {
    if (terminalReads.get(key) !== current) return
    current.at = performance.now()
    setTimeout(release, 1000).unref()
  }, release)
  return result
}

export async function currentTerminal(): Promise<Terminal | null> {
  const terminals = await listTerminals(demoEndpoint)
  const matches = terminals.filter(t => t.labels?.['inbox.prototype'] === 'exact')
  if (matches.length > 1) throw new Error('More than one prototype session is running.')
  return matches[0] ?? null
}

export async function agentExec(
  endpoint: (CoreEndpoint & { machineId?: string }) | null,
  argv: string[],
  input?: string,
  outputLimit = 1024,
): Promise<unknown> {
  const command = endpoint?.machineId
    ? [
        'hc',
        'exec',
        '--on',
        endpoint.machineId,
        '--timeout',
        '5',
        ...(input === undefined ? [] : ['-i']),
        '--',
        ...argv,
      ]
    : argv
  const child = Bun.spawn(command, {
    env: endpoint ? coreEnvironment(endpoint) : process.env,
    stdin: input === undefined ? 'ignore' : 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (input !== undefined && child.stdin) {
    child.stdin.write(input)
    child.stdin.end()
  }
  const timeout = setTimeout(() => child.kill(), 7000)
  try {
    const [stdout, stderr, code] = await Promise.all([
      limitedText(child.stdout, outputLimit, () => child.kill()),
      limitedText(child.stderr, 4096, () => child.kill()),
      child.exited,
    ])
    if (code !== 0) throw new Error(stderr.trim() || 'The operation could not be confirmed.')
    try {
      return JSON.parse(stdout)
    } catch {
      throw new Error('The operation returned an unreadable acknowledgment.')
    }
  } finally {
    clearTimeout(timeout)
  }
}

async function limitedText(stream: ReadableStream<Uint8Array>, limit: number, stop: () => void): Promise<string> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > limit) {
        stop()
        throw new Error('The host response is too large.')
      }
      chunks.push(part.value)
    }
    return Buffer.concat(chunks).toString('utf8')
  } finally {
    reader.releaseLock()
  }
}
