import { spawn } from 'node:child_process'

import { clipboardCommands, noClipboardCommand } from '../core/runtime/clipboard-commands'
import type { RunWithInput } from './run'

const COPY_TIMEOUT_MS = 5000

/** Without a UTF-8 locale, `pbcopy` reads its input as Mac OS Roman, and an app opened from the Finder passes none. */
const PBCOPY_ENV = { LC_ALL: 'en_US.UTF-8' }

const spawnClipboard = (argv: string[], text: string, env: Record<string, string>): Promise<boolean> =>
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
      const child = spawn(file, rest, {
        cwd: '/',
        env: { ...process.env, ...env },
        stdio: ['pipe', 'ignore', 'ignore'],
      })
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
  exec?: RunWithInput,
  platform: string = process.platform,
): Promise<string | null> {
  const commands = clipboardCommands(platform)
  const env = platform === 'darwin' ? PBCOPY_ENV : {}
  for (const argv of commands) {
    const ok = exec
      ? (await exec(argv, { cwd: '/', timeoutMs: COPY_TIMEOUT_MS, env, input: text })).code === 0
      : await spawnClipboard(argv, text, env)
    if (ok) return null
  }

  return noClipboardCommand(commands)
}
