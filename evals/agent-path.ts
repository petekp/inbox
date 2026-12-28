import { spawnSync } from 'node:child_process'
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

import type { Case } from './agent-checks'
import { IsolationError } from './eval-errors'
import { isPathWithin, safeRelativePath } from './eval-isolation'

/** The folders macOS keeps its own programs in, such as `sh`, `ls` and `git`. */
const SYSTEM_FOLDERS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']

/** What refusing stubs print when a case gives no script of its own for these host CLIs. */
const REFUSING_TEXT: Record<string, string> = {
  hc: 'hc is not available in an eval run',
  gh: 'gh is not available in an eval run',
  glab: 'glab is not available in an eval run',
}

const refusingStub = (name: string) => `#!/bin/sh\necho '${REFUSING_TEXT[name]}' >&2\nexit 1\n`

/** Default refusing stubs for host CLIs that could reach Herdr or signed-in forge accounts. */
const DEFAULT_STUBS: Record<string, string> = {
  hc: refusingStub('hc'),
  gh: refusingStub('gh'),
  glab: refusingStub('glab'),
}

/** Resolves fixture-relative `rel` inside `root`, throwing `IsolationError` if it escapes. */
export function safeJoin(root: string, rel: string): string {
  const clean = safeRelativePath(rel)
  if (!clean) throw new IsolationError(`unsafe fixture path: ${rel}`)
  const absRoot = resolve(root)
  const target = resolve(absRoot, clean)
  if (!isPathWithin(absRoot, target)) throw new IsolationError(`fixture path escapes sandbox: ${rel}`)

  return target
}

/** Writes the case's scripts to `bin`, and refusing `hc`/`gh`/`glab` stubs unless the case overrides them. */
export function writeScripts(c: Case, bin: string): void {
  mkdirSync(bin, { recursive: true })
  for (const [name, script] of Object.entries({ ...DEFAULT_STUBS, ...c.bin })) {
    if (name.includes('/')) throw new IsolationError(`unsafe script name: ${name}`)
    const target = safeJoin(bin, name)
    writeFileSync(target, script)
    chmodSync(target, 0o755)
  }
}

/**
 * `PATH` for an agent's shell in one run: only the run's scripts and macOS system folders, so no signed-in host CLI
 * installed outside the system folders reaches the agent.
 */
export function shellPath(_c: Case, bin: string): string {
  return [bin, ...SYSTEM_FOLDERS].join(delimiter)
}

/**
 * Why `hc`, `gh`, or `glab` would resolve outside the run's refusing stubs, or null when every stub wins. Checks
 * `command -v` in both `sh -c` and a `zsh` login shell (with the `.zprofile` PATH reset Codex uses), without
 * executing `hc send` or any real forge command.
 */
export function realHcProblem(): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agent-stubs-'))
  try {
    const bin = join(dir, 'bin')
    const emptyCase: Case = { name: 'preflight', about: '', prompt: '', checks: [] }
    writeScripts(emptyCase, bin)
    const path = shellPath(emptyCase, bin)
    writeFileSync(join(dir, '.zprofile'), `export PATH='${path.replaceAll("'", `'\\''`)}'\n`)
    const env = { PATH: path, HOME: dir }
    const realBin = realpathSync(bin)
    const shells: [string, string][] = [
      ['/bin/sh', '-c'],
      ['/bin/zsh', '-lc'],
    ]
    for (const [shell, flag] of shells) {
      for (const tool of Object.keys(DEFAULT_STUBS)) {
        const r = spawnSync(shell, [flag, `command -v ${tool}`], { env, encoding: 'utf8' })
        if (r.error) return `${shell} ${flag} failed to run for ${tool}: ${r.error.message}`
        const found = (r.stdout ?? '').trim()
        const expected = join(bin, tool)
        let matches = found === expected
        if (!matches && found) {
          try {
            matches = realpathSync(found) === join(realBin, tool)
          } catch {}
        }
        if (r.status !== 0 || !matches)
          return `${shell} ${flag} resolves ${tool} to ${found || 'nothing'}, not refusing stub ${expected}`
      }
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
