import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { CONTROL_SLICE_VERSION, exportControlSlice } from './compare-slice'
import type { ControlSlice, SliceCallSettings } from './compare-slice'

export type ControlProbePaths = {
  probe: string
  ompProbe: string
  agyHook: string
}

type FullCallSettings = SliceCallSettings & {
  codexInboxEffort: string | null
  codexAgentEffort: string | null
  modInboxModel: string | null
  modInboxMaxTokens: number | null
  modInboxEffort: string | null
}

export type LoadedSlice = {
  ref: string
  sha: string
  version: number
  slice: ControlSlice
  callSettings: FullCallSettings
  srcDir: string | null
  probePaths: ControlProbePaths | null
  cleanup: () => void
}

function gitOut(root: string, args: string[]): string | null {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  if (r.status !== 0) return null
  return r.stdout.trim()
}

function gitOk(root: string, args: string[]): boolean {
  const r = spawnSync('git', ['-C', root, ...args], { stdio: 'ignore' })
  return r.status === 0
}

export function findEsbuild(root: string): string {
  for (const rel of ['node_modules/.bin/esbuild', 'codex/node_modules/.bin/esbuild']) {
    const candidate = resolve(root, rel)
    if (existsSync(candidate)) return candidate
  }
  throw new Error(`esbuild not found under ${root}; run npm ci first`)
}

function readTextIfPresent(dir: string, rel: string): string | null {
  const p = join(dir, rel)
  return existsSync(p) ? readFileSync(p, 'utf8') : null
}

function matchStr(text: string | null, re: RegExp): string | null {
  if (!text) return null
  return text.match(re)?.[1] ?? null
}

function matchNum(text: string | null, re: RegExp): number | null {
  const raw = matchStr(text, re)
  if (raw === null) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/** Reads host call settings that live in source files HEAD runs in both arms (so mismatches are refused). */
function readSourceCallSettings(dir: string, sliceSettings: SliceCallSettings): FullCallSettings {
  const codexUpdate = readTextIfPresent(dir, 'codex/src/update.ts')
  const agentHosts = readTextIfPresent(dir, 'evals/agent-hosts.ts')
  const modInboxModelFile = readTextIfPresent(dir, 'hooks/mod/inbox-model.ts')
  const modHost = readTextIfPresent(dir, 'hooks/mod/mod-host.ts')

  return {
    ...sliceSettings,
    codexInboxEffort: matchStr(codexUpdate, /model_reasoning_effort\s*=\s*"([^"]+)"/),
    codexAgentEffort: matchStr(agentHosts, /const CODEX_EFFORT\s*=\s*'([^']+)'/),
    modInboxModel: matchStr(modInboxModelFile, /export const MODEL\s*=\s*'([^']+)'/),
    modInboxMaxTokens: matchNum(modHost, /\bmaxTokens:\s*(\d+)/),
    modInboxEffort: matchStr(modHost, /\beffort:\s*'([^']+)'/),
  }
}

/**
 * Returns every call setting that differs between `control` and `candidate`. When non-empty, `--compare` must
 * refuse with exit 2 because HEAD's settings run in both arms.
 */
export function diffCallSettings(control: FullCallSettings, candidate: FullCallSettings): string[] {
  const diffs: string[] = []
  const compareFlat = (prefix: string, a: Record<string, unknown>, b: Record<string, unknown>) => {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    for (const k of keys) {
      const av = a[k]
      const bv = b[k]
      const label = prefix ? `${prefix}.${k}` : k
      if (av && bv && typeof av === 'object' && typeof bv === 'object' && !Array.isArray(av) && !Array.isArray(bv)) {
        compareFlat(label, av as Record<string, unknown>, bv as Record<string, unknown>)
      } else if (JSON.stringify(av) !== JSON.stringify(bv)) {
        diffs.push(`${label}: control=${JSON.stringify(av)}, candidate=${JSON.stringify(bv)}`)
      }
    }
  }
  compareFlat('', control as unknown as Record<string, unknown>, candidate as unknown as Record<string, unknown>)
  return diffs
}

/**
 * Validates that `ref` resolves to a commit allowed as a control arm:
 * 1. It must be an ancestor of `origin/next` OR pointed to by a `v*` release tag (never an arbitrary untrusted ref).
 * 2. It must contain `evals/compare-slice.ts` (refs predating PR 4a's exporter interface are explicitly refused).
 */
export function validateControlRef(root: string, ref: string): { ref: string; sha: string } {
  const trimmed = ref.trim()
  if (!trimmed || trimmed.startsWith('-')) throw new Error(`Invalid control ref: ${JSON.stringify(ref)}`)
  const sha = gitOut(root, ['rev-parse', '--verify', '--quiet', `${trimmed}^{commit}`])
  if (!sha) throw new Error(`Unknown control ref "${ref}": could not resolve to a commit`)

  const hasOriginNext = gitOk(root, ['rev-parse', '--verify', '--quiet', 'origin/next^{commit}'])
  const isOriginNextAncestor = hasOriginNext && gitOk(root, ['merge-base', '--is-ancestor', sha, 'origin/next'])
  const releaseTags = (gitOut(root, ['tag', '--points-at', sha, '--list', 'v*']) ?? '')
    .split('\n')
    .map(t => t.trim())
    .filter(Boolean)
  if (!isOriginNextAncestor && releaseTags.length === 0) {
    throw new Error(
      `Refused control ref "${ref}" (${sha.slice(0, 9)}): control refs must be an ancestor of origin/next or a v* release tag.`,
    )
  }

  if (!gitOk(root, ['cat-file', '-e', `${sha}:evals/compare-slice.ts`])) {
    throw new Error(
      `Refused control ref "${ref}" (${sha.slice(0, 9)}): predates the compare control-arm exporter (evals/compare-slice.ts). Use a ref from PR 4a or later, or pass --aa for a HEAD-vs-HEAD smoke check.`,
    )
  }

  return { ref: trimmed, sha }
}

/**
 * Extracts `ref` via `git archive` into a clean temp folder (never touching the working tree or executing any script
 * from the control ref), bundles `evals/compare-slice.ts` (and agent probes when requested) using HEAD's `esbuild`,
 * and dynamically imports the versioned `exportControlSlice()` interface.
 */
export async function loadControlSlice(
  root: string,
  ref: string,
  opts?: { needAgentProbes?: boolean },
): Promise<LoadedSlice> {
  const { sha } = validateControlRef(root, ref)
  const dir = mkdtempSync(join(tmpdir(), 'inbox-compare-ctrl-'))
  const srcDir = join(dir, 'src')
  const outDir = join(dir, 'out')
  mkdirSync(srcDir, { recursive: true })
  mkdirSync(outDir, { recursive: true })
  const cleanup = () => rmSync(dir, { recursive: true, force: true })

  try {
    const archive = spawnSync('git', ['-C', root, 'archive', '--format=tar', sha], { maxBuffer: 1 << 28 })
    if (archive.status !== 0 || !archive.stdout) {
      throw new Error(`git archive failed for ${ref} (${sha.slice(0, 9)}): ${String(archive.stderr ?? '')}`)
    }
    const untar = spawnSync('tar', ['-xf', '-', '-C', srcDir], { input: archive.stdout })
    if (untar.status !== 0) {
      throw new Error(`tar extract failed for ${ref} (${sha.slice(0, 9)}): ${String(untar.stderr ?? '')}`)
    }

    const esbuildBin = findEsbuild(root)
    const sliceEntry = join(srcDir, 'evals', 'compare-slice.ts')
    const sliceOut = join(outDir, 'compare-slice.mjs')
    execFileSync(
      esbuildBin,
      [
        sliceEntry,
        '--bundle',
        '--platform=node',
        '--format=esm',
        '--tsconfig-raw={}',
        `--outfile=${sliceOut}`,
        '--log-level=warning',
      ],
      { cwd: srcDir, encoding: 'utf8', timeout: 60_000 },
    )

    let probePaths: ControlProbePaths | null = null
    if (opts?.needAgentProbes) {
      const probeEntries = ['probe.ts', 'omp-probe.ts', 'agy-probe-hook.ts'].map(f => join(srcDir, 'evals', f))
      for (const entry of probeEntries) {
        if (!existsSync(entry)) {
          throw new Error(`Control ref ${ref} (${sha.slice(0, 9)}) is missing required probe ${entry}`)
        }
      }
      execFileSync(
        esbuildBin,
        [
          ...probeEntries,
          '--bundle',
          '--platform=node',
          '--format=esm',
          '--tsconfig-raw={}',
          `--outdir=${outDir}`,
          '--out-extension:.js=.mjs',
          '--log-level=warning',
        ],
        { cwd: srcDir, encoding: 'utf8', timeout: 60_000 },
      )
      probePaths = {
        probe: join(outDir, 'probe.mjs'),
        ompProbe: join(outDir, 'omp-probe.mjs'),
        agyHook: join(outDir, 'agy-probe-hook.mjs'),
      }
    }

    const mod = (await import(pathToFileURL(sliceOut).href)) as {
      CONTROL_SLICE_VERSION?: unknown
      exportControlSlice?: unknown
    }
    if (mod.CONTROL_SLICE_VERSION !== CONTROL_SLICE_VERSION || typeof mod.exportControlSlice !== 'function') {
      throw new Error(
        `Incompatible control slice version at ${ref} (${sha.slice(0, 9)}): got ${String(mod.CONTROL_SLICE_VERSION)}, expected ${CONTROL_SLICE_VERSION}`,
      )
    }
    const slice = (mod.exportControlSlice as () => ControlSlice)()
    if (slice.version !== CONTROL_SLICE_VERSION) {
      throw new Error(`Control slice returned version ${slice.version}, expected ${CONTROL_SLICE_VERSION}`)
    }

    const callSettings = readSourceCallSettings(srcDir, slice.callSettings)
    return { ref, sha, version: slice.version, slice, callSettings, srcDir, probePaths, cleanup }
  } catch (e) {
    cleanup()
    throw e
  }
}

/** Loads HEAD's own product slice in-process (used for the candidate arm and for `--aa` HEAD-vs-HEAD smoke checks). */
export function loadHeadSlice(root: string, probePaths: ControlProbePaths | null = null): LoadedSlice {
  const sha = gitOut(root, ['rev-parse', 'HEAD']) ?? 'HEAD'
  const slice = exportControlSlice()
  const callSettings = readSourceCallSettings(root, slice.callSettings)
  return { ref: 'HEAD', sha, version: slice.version, slice, callSettings, srcDir: root, probePaths, cleanup: () => {} }
}
