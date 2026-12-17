import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'

import type { Case } from './agent-checks'

/** The folders macOS keeps its own programs in, such as `sh`, `ls` and `git`. */
const SYSTEM_FOLDERS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']

/**
 * `PATH` for an agent's shell in one run. A case with scripts puts them first. A case with `ownPath` gets only its
 * scripts and the system folders, so no other program installed on this Mac, such as a signed-in `glab`, reaches the
 * agent.
 */
export function shellPath(c: Case, bin: string): string | undefined {
  if (c.ownPath) return [bin, ...SYSTEM_FOLDERS].join(delimiter)

  return c.bin ? [bin, process.env.PATH].filter(Boolean).join(delimiter) : process.env.PATH
}

/**
 * The absolute path of a program found on this process's `PATH`. A run starts its agent with the run's `PATH`, which
 * may not hold the agent's own folder.
 */
export function programPath(name: string): string {
  if (name.includes('/')) return name
  for (const folder of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const path = join(folder, name)
    try {
      accessSync(path, constants.X_OK)
      return path
    } catch {}
  }
  throw new Error(`${name} is not on PATH`)
}
