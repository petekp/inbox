import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'

import { herdrLog } from './herdr-log'

/** The update process's mode that runs only the Status call a hook claimed for the running turn. */
export const STATUS_REFRESH = 'status-refresh'

/** The update process's mode that runs only the call that tells the person what changed while they were away. */
export const AWAY_CALL = 'away'

export type UpdateMode = typeof STATUS_REFRESH | typeof AWAY_CALL

/**
 * Starts the update in a detached process, so a model call longer than a host's hook or server limit still finishes.
 * With a `mode`, the process runs only that mode's call. The process gets the state folder as `INBOX_DATA`, which the
 * host's update entry reads.
 */
export function detachedUpdate(
  dir: string,
  env: NodeJS.ProcessEnv,
  script: string,
): (sessionId: string, mode?: UpdateMode) => void {
  const path = resolve(script)
  return (sessionId, mode) => {
    const child = spawn(process.execPath, [path, sessionId, ...(mode ? [mode] : [])], {
      cwd: dirname(path),
      detached: true,
      stdio: 'ignore',
      env: { ...env, INBOX_DATA: dir },
    })
    child.once('error', error => herdrLog(dir)(`Could not start the inbox update: ${error.message}`))
    child.unref()
  }
}
