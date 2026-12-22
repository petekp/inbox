import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'

import { programPath } from './agent-path'

type CliSpec = string | { cli: string; version?: () => string | null }

export type CliSnapshot = {
  path: string
  realPath: string | null
  sha256: string | null
  version: string | null
}

function hashFile(path: string): string | null {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
  } catch {
    return null
  }
}

function cliVersion(cli: string): string | null {
  try {
    return execFileSync(cli, ['--version'], { encoding: 'utf8', timeout: 30_000 }).trim()
  } catch {
    return null
  }
}

/** Resolves each CLI binary to its real path and records its version and SHA-256 without copying the binary. */
export function snapshotClis(specs: Record<string, CliSpec>): Record<string, CliSnapshot> {
  const out: Record<string, CliSnapshot> = {}
  for (const [name, spec] of Object.entries(specs)) {
    const cli = typeof spec === 'string' ? spec : spec.cli
    let resolved = cli
    let realPath: string | null = null
    let sha256: string | null = null
    try {
      resolved = programPath(cli)
      if (existsSync(resolved)) {
        realPath = realpathSync(resolved)
        sha256 = hashFile(realPath)
      }
    } catch {}
    const version =
      typeof spec === 'string' ? (realPath ? cliVersion(cli) : null) : spec.version ? spec.version() : cliVersion(cli)
    out[name] = { path: resolved, realPath, sha256, version }
  }

  return out
}

/** SHA-256 of the running script/bundle file, or undefined if unreadable. */
export function bundleSha256(scriptPath: string | undefined): string | undefined {
  if (!scriptPath) return undefined
  return hashFile(scriptPath) ?? undefined
}

/** Compares start and end CLI snapshots, returning human-readable descriptions of any CLI that changed mid-pass. */
export function changedCliSnapshots(before: Record<string, CliSnapshot>, after: Record<string, CliSnapshot>): string[] {
  const changed: string[] = []
  for (const name of Object.keys(before)) {
    const a = before[name]!
    const b = after[name]
    if (!b || a.realPath !== b.realPath || a.sha256 !== b.sha256 || a.version !== b.version) {
      changed.push(
        `${name} changed mid-pass (${a.version ?? 'unknown'} [${a.sha256?.slice(0, 12) ?? 'missing'}] -> ${b?.version ?? 'unknown'} [${b?.sha256?.slice(0, 12) ?? 'missing'}])`,
      )
    }
  }

  return changed
}
