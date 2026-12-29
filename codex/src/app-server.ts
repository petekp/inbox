// A short-lived `codex app-server`, asked over stdio.

import { spawn } from 'node:child_process'
import { homedir } from 'node:os'

export type AppServerCall = (method: string, params: Record<string, unknown>) => Promise<unknown>

/**
 * Runs `use` against a `codex app-server` it starts and stops. The server starts in the home folder, since the MCP
 * server's own folder is the plugin's version folder, which an update deletes while the process runs. `isExperimental`
 * asks for the methods Codex marks experimental. Null when the server cannot start or answer in time, or `use` throws.
 */
export function withAppServer<T>(
  cli: string,
  use: (call: AppServerCall) => Promise<T>,
  { timeoutMs = 10_000, isExperimental = false }: { timeoutMs?: number; isExperimental?: boolean } = {},
): Promise<T | null> {
  return new Promise(resolve => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(cli, ['app-server'], { cwd: homedir(), stdio: ['pipe', 'pipe', 'ignore'] })
    } catch {
      resolve(null)
      return
    }
    const waiting = new Map<number, { answer: (result: unknown) => void; refuse: (error: Error) => void }>()
    let buffer = ''
    let nextId = 1
    let isDone = false
    const finish = (result: T | null) => {
      if (isDone) return
      isDone = true
      clearTimeout(timer)
      child.kill()
      resolve(result)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    const send = (message: Record<string, unknown>) => child.stdin?.write(`${JSON.stringify(message)}\n`)
    const call: AppServerCall = (method, params) =>
      new Promise((answer, refuse) => {
        const id = nextId++
        waiting.set(id, { answer, refuse })
        send({ id, method, params })
      })
    child.on('error', () => finish(null))
    child.on('exit', () => finish(null))
    child.stdin?.on('error', () => finish(null))
    child.stdout?.on('data', chunk => {
      buffer += String(chunk)
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        let message: { id?: number; result?: unknown; error?: { message?: string } }
        try {
          message = JSON.parse(line)
        } catch {
          continue
        }
        const asked = message.id === undefined ? undefined : waiting.get(message.id)
        if (message.id === undefined || !asked) continue
        waiting.delete(message.id)
        if (message.error) asked.refuse(new Error(message.error.message ?? 'app-server refused the call'))
        else asked.answer(message.result)
      }
    })
    const capabilities = isExperimental ? { capabilities: { experimentalApi: true } } : {}
    void call('initialize', { clientInfo: { name: 'inbox', version: '0' }, ...capabilities })
      .then(() => {
        send({ method: 'initialized' })
        return use(call)
      })
      .then(finish, () => finish(null))
  })
}
