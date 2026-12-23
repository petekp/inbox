import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GoalPartId } from '../core/domain/status-prompt-goal'
import type { Agent as AgentName } from './agent-checks'
import type { CaseFile } from './agent-press'
import { findEsbuild } from './compare-export'
import type { ControlSlice } from './compare-slice'
import { selectCompareScope, SENTINEL_CAP } from './impact-sentinels'
import type { CompareSuite, ScopedBlock } from './impact-sentinels'
import type { Agent as ModelAgent } from './model-agents'
import type { Case as ModelCase } from './model-case'
import type { Replay } from './status-replay'

const MODEL_AGENTS: readonly ModelAgent[] = ['claude', 'codex', 'agy']
const AGENT_HOSTS: readonly AgentName[] = ['claude', 'codex', 'omp', 'agy']

/** The real control-arm bundle entrypoints: every transitive file bundled here is tracked by esbuild's metafile. */
const CONTROL_ENTRYPOINTS = [
  'evals/compare-slice.ts',
  'evals/probe.ts',
  'evals/omp-probe.ts',
  'evals/agy-probe-hook.ts',
]

/** Call-runner files that HEAD supplies to both arms; any edit to them invalidates a head-vs-control compare. */
const HEAD_SHARED_CALL_FILES = new Set([
  'codex/src/update.ts',
  'antigravity/src/inbox-model.ts',
  'antigravity/src/call-timeout.ts',
  'evals/claude-model.ts',
  'hooks/mod/mod-host.ts',
  'hooks/mod/inbox-model.ts',
  'evals/agent-hosts.ts',
  'evals/omp-agent.ts',
  'evals/agy-agent.ts',
  'evals/agy-model.ts',
  'evals/model-agents.ts',
])

const HOST_TEXT_FILES: Record<AgentName, string> = {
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

function changedFilesSince(root: string, controlSha: string): Set<string> {
  const diff = gitLines(root, ['diff', '--name-only', controlSha])
  const untracked = gitLines(root, ['ls-files', '--others', '--exclude-standard'])
  return new Set([...diff, ...untracked])
}

/** Builds the real import graph of `CONTROL_ENTRYPOINTS` from esbuild's metafile. */
function buildMetaGraph(esbuildBin: string, cwd: string): MetaGraph {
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

function mergeGraphs(a: MetaGraph, b: MetaGraph): MetaGraph {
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

function reachable(graph: MetaGraph, roots: readonly string[], blocked: ReadonlySet<string>): Set<string> {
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

function otherHostFiles(host: AgentName): Set<string> {
  const blocked = new Set<string>()
  for (const h of AGENT_HOSTS) {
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

function gitCasesByName(root: string, sha: string, folder: string): Map<string, string> {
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

function directReplayEdits(root: string, changedFiles: ReadonlySet<string>, replays: readonly Replay[]): string[] {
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

type DetectImpactOptions = {
  root: string
  controlSha: string
  controlSrcDir: string | null
  control: ControlSlice
  candidate: ControlSlice
  suites: readonly CompareSuite[]
  agents: readonly AgentName[]
  modelCases: readonly ModelCase[]
  agentCaseFiles: readonly CaseFile[]
  replays: readonly Replay[]
  isGuided: boolean
  without?: readonly GoalPartId[]
  cap?: number
  seed?: number
  explicitCases?: readonly string[]
  explicitReplays?: readonly string[]
  isAA?: boolean
}

type ImpactReport = {
  scopes: ScopedBlock[]
  omittedHosts: string[]
  uncoveredFiles: string[]
  sharedCallCodeChanges: string[]
  deletedCases: string[]
  hasAnyChange: boolean
}

/**
 * Computes exact per-(suite, host) impact from the real control-arm bundle metafile (`compare-slice.ts` + probes),
 * always comparing rendered per-case texts case by case so known differing cases are never dropped by the cap.
 */
export function detectCompareImpact(opts: DetectImpactOptions): ImpactReport {
  const cap = opts.cap ?? SENTINEL_CAP
  const without = opts.without ?? []
  const changed = opts.isAA ? new Set<string>() : changedFilesSince(opts.root, opts.controlSha)
  const sharedCallCodeChanges = [...changed].filter(f => HEAD_SHARED_CALL_FILES.has(f)).sort()

  const esbuildBin = findEsbuild(opts.root)
  const headGraph = buildMetaGraph(esbuildBin, opts.root)
  const graph =
    opts.controlSrcDir && opts.controlSrcDir !== opts.root
      ? mergeGraphs(headGraph, buildMetaGraph(esbuildBin, opts.controlSrcDir))
      : headGraph

  const allBundled = new Set<string>(graph.keys())
  const ignoreInSlice = new Set<string>([
    ...HEAD_SHARED_CALL_FILES,
    'evals/compare-slice.ts',
    'evals/status-facts.ts',
    'evals/status-rule-helpers.ts',
    'evals/status-page-text.ts',
  ])

  const suiteReach = (roots: readonly string[], host: AgentName): Set<string> => {
    const blocked = new Set<string>([...ignoreInSlice, ...otherHostFiles(host)])
    return reachable(graph, roots, blocked)
  }

  const sliceDirect = graph.get('evals/compare-slice.ts') ?? new Set<string>()
  const modelRoots = [...sliceDirect].filter(
    f =>
      f === 'evals/model-case.ts' ||
      f.includes('reply-parse') ||
      f.includes('ledger-update') ||
      f.includes('conversation'),
  )
  const statusRoots = [...sliceDirect].filter(
    f => f === 'evals/status-replay.ts' || f.includes('status-prompt') || f.includes('status-records'),
  )
  const agentRoots = (h: AgentName) => [
    'evals/agent-press.ts',
    'evals/agent-reads.ts',
    'evals/probe-tools.ts',
    'evals/agent-session.ts',
    ...(h === 'omp' ? ['evals/omp-probe.ts'] : ['evals/probe.ts']),
    ...(h === 'agy' ? ['evals/agy-plugin.ts', 'evals/agy-probe-hook.ts'] : []),
    HOST_TEXT_FILES[h],
  ]

  const modelMeta: Record<ModelAgent, Set<string>> = {
    claude: suiteReach([...modelRoots, HOST_TEXT_FILES.claude], 'claude'),
    codex: suiteReach([...modelRoots, HOST_TEXT_FILES.codex], 'codex'),
    agy: suiteReach([...modelRoots, HOST_TEXT_FILES.agy], 'agy'),
  }
  const agentMeta: Record<AgentName, Set<string>> = {
    claude: suiteReach(agentRoots('claude'), 'claude'),
    codex: suiteReach(agentRoots('codex'), 'codex'),
    omp: suiteReach(agentRoots('omp'), 'omp'),
    agy: suiteReach(agentRoots('agy'), 'agy'),
  }
  const statusMeta: Record<ModelAgent, Set<string>> = {
    claude: suiteReach([...statusRoots, HOST_TEXT_FILES.claude], 'claude'),
    codex: suiteReach([...statusRoots, HOST_TEXT_FILES.codex], 'codex'),
    agy: suiteReach([...statusRoots, HOST_TEXT_FILES.agy], 'agy'),
  }

  const assignedBundled = new Set<string>()
  for (const s of [...Object.values(modelMeta), ...Object.values(agentMeta), ...Object.values(statusMeta)]) {
    for (const f of s) assignedBundled.add(f)
  }

  const isCaseOrReplayFile = (f: string) =>
    (f.startsWith('evals/cases/') && f.endsWith('.json')) ||
    (f.startsWith('evals/agent-cases/') && f.endsWith('.json')) ||
    (f.startsWith('evals/replays/') && f.endsWith('.ts')) ||
    f === 'evals/status-replays.ts'

  const isModelReadOutsideSuites = (f: string) =>
    f === 'hooks/compare-page/instructions.txt' || f === 'hooks/compare-page.html'

  const isEvalFile = (f: string) => f.startsWith('evals/')

  const uncoveredFiles = [...changed]
    .filter(
      f =>
        !assignedBundled.has(f) &&
        !HEAD_SHARED_CALL_FILES.has(f) &&
        !isCaseOrReplayFile(f) &&
        ((allBundled.has(f) && !ignoreInSlice.has(f)) || isEvalFile(f) || isModelReadOutsideSuites(f)),
    )
    .sort()

  const changedHits = (files: ReadonlySet<string>) => [...changed].filter(f => files.has(f)).sort()
  const omittedHosts: string[] = []
  const deletedCases: string[] = []
  const blocks: ScopedBlock[] = []

  const prevModelCases = opts.isAA
    ? new Map<string, string>()
    : gitCasesByName(opts.root, opts.controlSha, 'evals/cases')
  const curModelNames = new Set(opts.modelCases.map(c => c.name))
  for (const prevName of prevModelCases.keys()) {
    if (!curModelNames.has(prevName)) deletedCases.push(`model/${prevName}`)
  }
  const directModel = opts.isAA
    ? []
    : opts.modelCases.filter(c => prevModelCases.get(c.name) !== JSON.stringify(c)).map(c => c.name)

  for (const agent of MODEL_AGENTS) {
    const hits = changedHits(modelMeta[agent])
    const sysChanged = !opts.isAA && opts.control.modelSystem(agent) !== opts.candidate.modelSystem(agent)
    const isSelected = opts.suites.includes('model') && opts.agents.includes(agent)
    const differingTexts: string[] = []
    if (!opts.isAA) {
      for (const c of opts.modelCases) {
        const a = opts.control.modelInputs(agent, c)
        const b = opts.candidate.modelInputs(agent, c)
        if (a.prompt !== b.prompt || a.system !== b.system || JSON.stringify(a.ledger) !== JSON.stringify(b.ledger)) {
          differingTexts.push(c.name)
        }
      }
    }
    const anyHit = hits.length > 0 || sysChanged || directModel.length > 0 || differingTexts.length > 0
    if (!isSelected) {
      if (anyHit) omittedHosts.push(`model/${agent}`)
      continue
    }
    const allNames = opts.modelCases.map(c => c.name)
    const reasons: string[] = []
    const impacted = new Set<string>(opts.isAA ? allNames : [...directModel, ...differingTexts])
    if (opts.isAA) {
      reasons.push('A/A smoke (HEAD vs HEAD)')
    } else {
      if (sysChanged) {
        reasons.push('systemText changed')
        for (const n of allNames) impacted.add(n)
      }
      if (hits.length > 0) {
        reasons.push(`${hits.length} bundled file(s): ${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', ...' : ''}`)
        for (const n of allNames) impacted.add(n)
      }
      if (differingTexts.length > 0) reasons.push(`${differingTexts.length} differing prompt/input(s)`)
      if (directModel.length > 0) reasons.push(`${directModel.length} case JSON edit(s)`)
    }
    blocks.push(
      selectCompareScope({
        suite: 'model',
        agent,
        allNames,
        impactedNames: [...impacted],
        directCaseEdits: directModel,
        differingTextNames: differingTexts,
        reasons,
        cap,
        seed: (opts.seed ?? 1) ^ 0x101,
        explicitNames: opts.explicitCases,
      }),
    )
  }

  const prevAgentCases = opts.isAA
    ? new Map<string, string>()
    : gitCasesByName(opts.root, opts.controlSha, 'evals/agent-cases')
  const curAgentNames = new Set(opts.agentCaseFiles.map(c => c.name))
  for (const prevName of prevAgentCases.keys()) {
    if (!curAgentNames.has(prevName)) deletedCases.push(`agent/${prevName}`)
  }

  for (const agent of AGENT_HOSTS) {
    const hostFiles = opts.agentCaseFiles.filter(c => c.agents?.includes(agent) ?? true)
    const allNames = hostFiles.map(c => c.name)
    const direct = opts.isAA
      ? []
      : hostFiles.filter(c => prevAgentCases.get(c.name) !== JSON.stringify(c)).map(c => c.name)
    const hits = changedHits(agentMeta[agent])
    const isClaudeGuided = agent === 'claude' && opts.isGuided
    const textChanged =
      !opts.isAA &&
      (opts.control.agentGuidance(agent) !== opts.candidate.agentGuidance(agent) ||
        (agent === 'claude' && opts.control.agentClaudeGuidedClose() !== opts.candidate.agentClaudeGuidedClose()) ||
        (agent === 'codex' && opts.control.agentCodexGuidance() !== opts.candidate.agentCodexGuidance()) ||
        (agent === 'agy' && opts.control.agentAgyGuidance() !== opts.candidate.agentAgyGuidance()) ||
        JSON.stringify(opts.control.agentServedTools(agent, null, isClaudeGuided)) !==
          JSON.stringify(opts.candidate.agentServedTools(agent, null, isClaudeGuided)) ||
        JSON.stringify(opts.control.agentServedTools(agent, '0.3.0', isClaudeGuided)) !==
          JSON.stringify(opts.candidate.agentServedTools(agent, '0.3.0', isClaudeGuided)))
    const differingTexts: string[] = []
    if (!opts.isAA) {
      for (const cf of hostFiles) {
        const ctrlCase = opts.control.agentWithPrompt(cf)
        const candCase = opts.candidate.agentWithPrompt(cf)
        if (
          ctrlCase.prompt !== candCase.prompt ||
          JSON.stringify(opts.control.agentReadsFor(agent, ctrlCase, opts.isGuided)) !==
            JSON.stringify(opts.candidate.agentReadsFor(agent, candCase, opts.isGuided))
        ) {
          differingTexts.push(cf.name)
        }
      }
    }
    const isSelected = opts.suites.includes('agent') && opts.agents.includes(agent)
    const anyHit = hits.length > 0 || textChanged || direct.length > 0 || differingTexts.length > 0
    if (!isSelected) {
      if (anyHit) omittedHosts.push(`agent/${agent}`)
      continue
    }
    const reasons: string[] = []
    const impacted = new Set<string>(opts.isAA ? allNames : [...direct, ...differingTexts])
    if (opts.isAA) {
      reasons.push('A/A smoke (HEAD vs HEAD)')
    } else {
      if (textChanged) {
        reasons.push('guidance/tools changed')
        for (const n of allNames) impacted.add(n)
      }
      if (hits.length > 0) {
        reasons.push(`${hits.length} bundled file(s): ${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', ...' : ''}`)
        for (const n of allNames) impacted.add(n)
      }
      if (differingTexts.length > 0) reasons.push(`${differingTexts.length} differing reads/notes/press`)
      if (direct.length > 0) reasons.push(`${direct.length} case JSON edit(s)`)
    }
    blocks.push(
      selectCompareScope({
        suite: 'agent',
        agent,
        allNames,
        impactedNames: [...impacted],
        directCaseEdits: direct,
        differingTextNames: differingTexts,
        reasons,
        cap,
        seed: (opts.seed ?? 1) ^ 0x202,
        explicitNames: opts.explicitCases,
      }),
    )
  }

  const directStatus = opts.isAA ? [] : directReplayEdits(opts.root, changed, opts.replays)
  const replayHelperChanged =
    !opts.isAA &&
    [...changed].some(f => f.startsWith('evals/replays/') && f.endsWith('.ts') && directStatus.length === 0)
  for (const agent of MODEL_AGENTS) {
    const hits = changedHits(statusMeta[agent])
    const sysChanged =
      !opts.isAA && opts.control.statusSystem(agent, without) !== opts.candidate.statusSystem(agent, without)
    const differingTexts: string[] = []
    if (!opts.isAA) {
      for (const r of opts.replays) {
        const a = opts.control.statusProbeTexts(agent, r, without)
        const b = opts.candidate.statusProbeTexts(agent, r, without)
        if (JSON.stringify(a) !== JSON.stringify(b)) differingTexts.push(r.name)
      }
    }
    const isSelected = opts.suites.includes('status') && opts.agents.includes(agent)
    const anyHit =
      hits.length > 0 || sysChanged || directStatus.length > 0 || differingTexts.length > 0 || replayHelperChanged
    if (!isSelected) {
      if (anyHit) omittedHosts.push(`status/${agent}`)
      continue
    }
    const allNames = opts.replays.map(r => r.name)
    const reasons: string[] = []
    const impacted = new Set<string>(opts.isAA ? allNames : [...directStatus, ...differingTexts])
    if (opts.isAA) {
      reasons.push('A/A smoke (HEAD vs HEAD)')
    } else {
      if (sysChanged) {
        reasons.push('STATUS_SYSTEM changed')
        for (const n of allNames) impacted.add(n)
      }
      if (hits.length > 0) {
        reasons.push(`${hits.length} bundled file(s): ${hits.slice(0, 3).join(', ')}${hits.length > 3 ? ', ...' : ''}`)
        for (const n of allNames) impacted.add(n)
      }
      if (replayHelperChanged) {
        reasons.push('replay builder/helper changed')
        for (const n of allNames) impacted.add(n)
      }
      if (differingTexts.length > 0) reasons.push(`${differingTexts.length} differing replay prompt(s)`)
      if (directStatus.length > 0) reasons.push(`${directStatus.length} replay edit(s)`)
    }
    blocks.push(
      selectCompareScope({
        suite: 'status',
        agent,
        allNames,
        impactedNames: [...impacted],
        directCaseEdits: directStatus,
        differingTextNames: differingTexts,
        reasons,
        cap,
        seed: (opts.seed ?? 1) ^ 0x303,
        explicitNames: opts.explicitReplays,
      }),
    )
  }

  return {
    scopes: blocks,
    omittedHosts,
    uncoveredFiles,
    sharedCallCodeChanges,
    deletedCases,
    hasAnyChange: opts.isAA === true || changed.size > 0,
  }
}
