import { execFile } from 'node:child_process'

import { etimeSeconds } from '../core/remote/ps-etime'

/** How long `ps` may take to give a process's age. */
const PS_TIMEOUT_MS = 2000

/** Whether process `pid` runs. A process this one may not signal runs. */
export function isPidRunning(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/** When process `pid` started, in ms since the epoch, to the second. Null when `ps` cannot tell. */
export function processStartedAt(pid: number): Promise<number | null> {
  if (pid === process.pid) return Promise.resolve(Date.now() - process.uptime() * 1000)
  return new Promise(resolve => {
    execFile('ps', ['-o', 'etime=', '-p', String(pid)], { timeout: PS_TIMEOUT_MS }, (err, stdout) => {
      const seconds = err ? null : etimeSeconds(stdout)
      resolve(seconds === null ? null : Date.now() - seconds * 1000)
    })
  })
}
