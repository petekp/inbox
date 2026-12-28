import { execFileSync } from 'node:child_process'

import { MACHINE_LOOKUP, machineOf } from '../../core/domain/machine-lookup'
import { THIS_MACHINE } from '../../node-host/pid'

const LOOKUP_TIMEOUT_MS = 2000

function ownMachine(): string {
  try {
    const stdout = execFileSync('sh', ['-c', MACHINE_LOOKUP], {
      encoding: 'utf8',
      timeout: LOOKUP_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return machineOf(stdout) ?? THIS_MACHINE
  } catch {
    return THIS_MACHINE
  }
}

/** This omp process, as `isProcessRunning` finds it from another one on the same machine. Read once, as omp starts. */
export const OWN_PROCESS = {
  pid: process.pid,
  startedAt: Math.round(Date.now() - process.uptime() * 1000),
  machine: ownMachine(),
}
