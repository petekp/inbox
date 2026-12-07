import { spawn } from 'node:child_process'

import type { Run } from '../core/domain/gh'
import { clipboardCommands, noClipboardCommand } from '../core/runtime/clipboard-commands'

const COPY_TIMEOUT_MS = 5000

/** A `Run` that also writes `input` to the command's stdin. */
type ClipboardExec = (args: string[], opts: Parameters<Run>[1] & { input?: string }) => ReturnType<Run>

const spawnClipboard = (argv: string[], text: string): Promise<boolean> =>
  new Promise(resolve => {
    const [file = '', ...rest] = argv
    if (!file) {
      resolve(false)
      return
    }
    let settled = false
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(ok)
    }
    try {
      const child = spawn(file, rest, { cwd: '/', stdio: ['pipe', 'ignore', 'ignore'] })
      timer = setTimeout(() => {
        timedOut = true
        child.kill()
        finish(false)
      }, COPY_TIMEOUT_MS)
      timer.unref?.()
      child.once('error', () => finish(false))
      child.once('exit', code => finish(!timedOut && code === 0))
      child.stdin?.on('error', () => {})
      child.stdin?.end(text)
    } catch {
      finish(false)
    }
  })

/** Puts `text` on the clipboard of the machine the process runs on. Returns null when copied, else why not. */
export async function copyToClipboard(
  text: string,
  exec?: ClipboardExec,
  platform: string = process.platform,
): Promise<string | null> {
  const commands = clipboardCommands(platform)
  for (const argv of commands) {
    const ok = exec
      ? (await exec(argv, { cwd: '/', timeoutMs: COPY_TIMEOUT_MS, input: text })).code === 0
      : await spawnClipboard(argv, text)
    if (ok) return null
  }

  return noClipboardCommand(commands)
}
