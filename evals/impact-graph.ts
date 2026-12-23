import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Agent as AgentName } from './agent-checks'
import type { Replay } from './status-replay'

/** The real control-arm bundle entrypoints: every transitive file bundled here is tracked by esbuild's metafile. */
const CONTROL_ENTRYPOINTS = [
  'evals/compare-slice.ts',
  'evals/probe.ts',
  'evals/omp-probe.ts',
  'evals/agy-probe-hook.ts',
]

export const HOST_TEXT_FILES: Record<AgentName, string> = {
  claude: 'core/domain/model-text.ts',
  codex: 'codex/src/texts.ts',
  omp: 'omp/src/texts.ts',
  agy: 'antigravity/src/texts.ts',
}

type MetaGraph = Map<string, Set<string>>

function gitLines(root: string, args: string[]): string[] {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  if (r.status !== 0) return []
  return r.stdout
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
}

export function changedFilesSince(root: string, controlSha: string): Set<string> {
  const diff = gitLines(root, ['diff', '--name-only', controlSha])
  const untracked = gitLines(root, ['ls-files', '--others', '--exclude-standard'])
  return new Set([...diff, ...untracked])
}

/** Builds the real import graph of `CONTROL_ENTRYPOINTS` from esbuild's metafile. */
export function buildMetaGraph(esbuildBin: string, cwd: string): MetaGraph {
  const present = CONTROL_ENTRYPOINTS.filter(p => existsSync(join(cwd, p)))
  if (present.length === 0) return new Map()
  const d = mkdtempSync(join(tmpdir(), 'inbox-impact-meta-'))
  const metaPath = join(d, 'meta.json')
  try {
    const r = spawnSync(
      esbuildBin,
      [
        ...present,
        '--bundle',
        '--platform=node',
        '--format=esm',
        '--tsconfig-raw={}',
        `--metafile=${metaPath}`,
        `--outdir=${join(d, 'out')}`,
        '--out-extension:.js=.mjs',
      ],
      { cwd, encoding: 'utf8', timeout: 60_000 },
    )
    if (r.status !== 0) throw new Error(`esbuild metafile failed: ${r.stderr}`)
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as {
      inputs?: Record<string, { imports?: { path?: string }[] }>
    }
    const graph: MetaGraph = new Map()
    for (const [file, info] of Object.entries(parsed.inputs ?? {})) {
      if (file.startsWith('<')) continue
      const edges = new Set<string>()
      for (const imp of info.imports ?? []) {
        if (imp.path && !imp.path.startsWith('<')) edges.add(imp.path)
      }
      graph.set(file, edges)
    }
    return graph
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
}

export function mergeGraphs(a: MetaGraph, b: MetaGraph): MetaGraph {
  const out: MetaGraph = new Map()
  for (const g of [a, b]) {
    for (const [k, edges] of g) {
      const target = out.get(k) ?? new Set<string>()
      for (const e of edges) target.add(e)
      out.set(k, target)
    }
  }
  return out
}

export function reachable(graph: MetaGraph, roots: readonly string[], blocked: ReadonlySet<string>): Set<string> {
  const seen = new Set<string>()
  const queue = roots.filter(r => graph.has(r) && !blocked.has(r))
  while (queue.length > 0) {
    const cur = queue.pop()
    if (!cur || seen.has(cur) || blocked.has(cur)) continue
    seen.add(cur)
    for (const nxt of graph.get(cur) ?? []) {
      if (!seen.has(nxt) && !blocked.has(nxt)) queue.push(nxt)
    }
  }
  return seen
}

export function otherHostFiles(host: AgentName): Set<string> {
  const blocked = new Set<string>()
  for (const h of ['claude', 'codex', 'omp', 'agy'] as const) {
    if (h !== host && h !== 'claude') blocked.add(HOST_TEXT_FILES[h])
  }
  if (host !== 'omp') blocked.add('evals/omp-probe.ts')
  if (host !== 'agy') {
    blocked.add('evals/agy-probe-hook.ts')
    blocked.add('evals/agy-plugin.ts')
    blocked.add('evals/agy-hook.ts')
  }
  return blocked
}

export function gitCasesByName(root: string, sha: string, folder: string): Map<string, string> {
  const files = gitLines(root, ['ls-tree', '--name-only', `${sha}:${folder}`]).filter(f => f.endsWith('.json'))
  const map = new Map<string, string>()
  for (const file of files) {
    const r = spawnSync('git', ['-C', root, 'show', `${sha}:${folder}/${file}`], { encoding: 'utf8' })
    if (r.status !== 0) continue
    try {
      const parsed: unknown = JSON.parse(r.stdout)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        if (item && typeof item === 'object' && 'name' in item && typeof item.name === 'string') {
          map.set(item.name, JSON.stringify(item))
        }
      }
    } catch {}
  }
  return map
}

export function directReplayEdits(
  root: string,
  changedFiles: ReadonlySet<string>,
  replays: readonly Replay[],
): string[] {
  const editedFiles = [...changedFiles].filter(f => f.startsWith('evals/replays/') && f.endsWith('.ts'))
  if (editedFiles.length === 0) return []
  const fileTexts = new Map<string, string>()
  for (const rel of editedFiles) {
    const abs = join(root, rel)
    if (existsSync(abs)) fileTexts.set(rel, readFileSync(abs, 'utf8'))
  }
  const direct: string[] = []
  for (const r of replays) {
    if (changedFiles.has(`evals/replays/${r.name}.ts`)) {
      direct.push(r.name)
      continue
    }
    const quotedSingle = `name: '${r.name}'`
    const quotedDouble = `name: "${r.name}"`
    for (const text of fileTexts.values()) {
      if (text.includes(quotedSingle) || text.includes(quotedDouble)) {
        direct.push(r.name)
        break
      }
    }
  }
  return direct
}
