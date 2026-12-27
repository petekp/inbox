import { execFile } from 'node:child_process'
import { readlinkSync } from 'node:fs'
import { hostname } from 'node:os'

import { etimeSeconds } from '../core/remote/ps-etime'

/** How long `ps` may take to give a process's age. */
const PS_TIMEOUT_MS = 2000

/** How late a process's start may read: `ps` gives its age in whole seconds, and takes a moment to answer. */
const START_SLACK_MS = 2000

/** Linux names here the set of process ids this process sees, which is a container's own. */
const PID_NAMESPACE = '/proc/self/ns/pid'

function pidNamespace(): string {
  try {
    return readlinkSync(PID_NAMESPACE)
  } catch {
    return ''
  }
}

/** The machine or container whose process ids this process sees. */
export const THIS_MACHINE = `${hostname()} ${pidNamespace()}`.trim()

/** This process, as `isProcessRunning` finds it from another one on the same machine. */
export const THIS_PROCESS = {
  pid: process.pid,
  startedAt: Math.round(Date.now() - process.uptime() * 1000),
  machine: THIS_MACHINE,
}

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

/**
 * Whether the process that had `pid` at `startedAt` still runs: the pid runs, and its process started no later. A
 * process that started after it took the pid of one that quit.
 */
export async function isProcessRunning(
  pid: number,
  startedAt: number | null,
  slackMs = START_SLACK_MS,
): Promise<boolean> {
  if (!isPidRunning(pid)) return false
  const runsSince = startedAt === null ? null : await processStartedAt(pid)

  return startedAt === null || runsSince === null || runsSince <= startedAt + slackMs
}
