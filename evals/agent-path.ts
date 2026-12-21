import { spawnSync } from 'node:child_process'
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import type { Case } from './agent-checks'

/** The folders macOS keeps its own programs in, such as `sh`, `ls` and `git`. */
const SYSTEM_FOLDERS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']

/** What a run's `hc` prints when its case gives no script for it. */
const NO_HC = 'hc is not available in an eval run'

/**
 * `hc` reaches the Herdr terminals on this Mac, so a run whose case gives no `hc` of its own gets one that refuses.
 * Otherwise a delegate case could send a message to a real session.
 */
const REFUSING_HC = `#!/bin/sh\necho '${NO_HC}' >&2\nexit 1\n`

/** Writes the case's scripts to `bin`, and a refusing `hc` unless the case gives one. */
export function writeScripts(c: Case, bin: string): void {
  mkdirSync(bin, { recursive: true })
  for (const [name, script] of Object.entries({ hc: REFUSING_HC, ...c.bin })) {
    writeFileSync(join(bin, name), script)
    chmodSync(join(bin, name), 0o755)
  }
}

/**
 * `PATH` for an agent's shell in one run, with the run's scripts first. A case with `ownPath` gets only its scripts and
 * the system folders, so no other program installed on this Mac, such as a signed-in `glab`, reaches the agent.
 */
export function shellPath(c: Case, bin: string): string {
  if (c.ownPath) return [bin, ...SYSTEM_FOLDERS].join(delimiter)

  return [bin, process.env.PATH].filter(Boolean).join(delimiter)
}

/**
 * Why `hc` would reach this Mac's Herdr from a run whose case gives no `hc`, or null when it refuses. It tries both
 * shells the agents run: `sh -c`, and a `zsh` login shell with an empty home, as Codex runs its commands.
 */
export function realHcProblem(): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agent-hc-'))
  try {
    const bin = join(dir, 'bin')
    writeScripts({ name: 'preflight', about: '', prompt: '', checks: [] }, bin)
    const env = { PATH: shellPath({ name: 'preflight', about: '', prompt: '', checks: [] }, bin), HOME: dir }
    const shells: [string, string][] = [
      ['/bin/sh', '-c'],
      ['/bin/zsh', '-lc'],
    ]
    for (const [shell, flag] of shells) {
      const r = spawnSync(shell, [flag, 'hc send t1 preflight'], { env, encoding: 'utf8' })
      if (r.status === 0 || !r.stderr.includes(NO_HC))
        return `${shell} ${flag} reaches an hc that is not the refusing one: ${(r.stdout + r.stderr).trim()}`
    }
    return null
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
