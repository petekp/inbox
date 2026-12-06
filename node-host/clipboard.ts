import { execFile } from 'node:child_process'

import type { Run } from '../core/domain/gh'
import { clipboardCommands, noClipboardCommand } from '../core/runtime/clipboard-commands'

const COPY_TIMEOUT_MS = 5000

/** A `Run` that also writes `input` to the command's stdin. */
type ClipboardExec = (args: string[], opts: Parameters<Run>[1] & { input?: string }) => ReturnType<Run>

const spawnClipboard = (argv: string[], text: string): Promise<boolean> =>
  new Promise(resolve => {
    const [file = '', ...rest] = argv
    try {
      const child = execFile(file, rest, { cwd: '/', timeout: COPY_TIMEOUT_MS, encoding: 'utf8' }, err => resolve(!err))
      child.stdin?.on('error', () => {})
      child.stdin?.end(text)
    } catch {
      resolve(false)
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
