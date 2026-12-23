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

const MODEL_HOST_FILE: Record<ModelAgent, string> = {
  claude: './core/domain/model-text.ts',
  codex: './codex/src/texts.ts',
  agy: './antigravity/src/texts.ts',
}

const AGENT_HOST_IMPORTS: Record<AgentName, string[]> = {
  claude: ['./core/domain/model-text.ts'],
  codex: ['./codex/src/texts.ts'],
  omp: ['./omp/src/texts.ts', './evals/omp-probe.ts'],
  agy: ['./antigravity/src/texts.ts', './evals/agy-plugin.ts', './evals/agy-probe-hook.ts'],
}

const MODEL_ENTRY_IMPORTS = [
  './core/domain/ledger-prompt.ts',
  './core/domain/inbox-text.ts',
  './core/domain/catch-up-text.ts',
  './core/domain/tool-schemas.ts',
  './core/runtime/record-tool.ts',
  './core/domain/reply-parse.ts',
  './core/domain/ledger-update.ts',
  './core/domain/conversation.ts',
  './core/domain/ledger.ts',
]

const AGENT_ENTRY_IMPORTS = [
  './core/runtime/tools.ts',
  './core/runtime/session-presses.ts',
  './core/domain/press-messages.ts',
  './core/domain/prs.ts',
  './core/domain/inbox-text.ts',
  './evals/probe-tools.ts',
  './evals/agent-session.ts',
  './evals/agent-press.ts',
]

const STATUS_ENTRY_IMPORTS = [
  './core/domain/status-prompt.ts',
  './core/domain/status.ts',
  './core/domain/status-ops.ts',
  './core/domain/status-retry.ts',
  './core/runtime/status-records.ts',
  './core/runtime/session-status.ts',
  './core/view/status-page.ts',
]

const STATUS_LEDGER_EXTRA_IMPORTS = ['./core/runtime/session-host.ts', './core/runtime/session-turns.ts']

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

/** Collects every transitive repo-relative input file from esbuild's metafile for a virtual entry module. */
function metaInputs(esbuildBin: string, cwd: string, imports: readonly string[]): Set<string> {
  const present = imports.filter(p => existsSync(join(cwd, p)))
  if (present.length === 0) return new Set()
  const d = mkdtempSync(join(tmpdir(), 'inbox-impact-meta-'))
  const metaPath = join(d, 'meta.json')
  try {
    const code = present.map(p => `import ${JSON.stringify(p)};`).join('\n')
    const r = spawnSync(
      esbuildBin,
      [
        '--bundle',
        '--platform=node',
        '--format=esm',
        '--loader=ts',
        '--tsconfig-raw={}',
        `--metafile=${metaPath}`,
        `--outfile=${join(d, 'out.mjs')}`,
      ],
      { cwd, input: code, encoding: 'utf8', timeout: 60_000 },
    )
    if (r.status !== 0) throw new Error(`esbuild metafile failed: ${r.stderr}`)
    const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as { inputs?: Record<string, unknown> }
    return new Set(Object.keys(parsed.inputs ?? {}).filter(k => !k.startsWith('<')))
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
}

function unionMeta(
  esbuildBin: string,
  root: string,
  controlSrcDir: string | null,
  imports: readonly string[],
): Set<string> {
  const out = metaInputs(esbuildBin, root, imports)
  if (controlSrcDir && controlSrcDir !== root) {
    for (const f of metaInputs(esbuildBin, controlSrcDir, imports)) out.add(f)
  }
  return out
}

/** Reads every JSON case by name from `folder` at `sha` so per-case edits are isolated even inside multi-case files. */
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
  explicitCases?: readonly string[]
  explicitReplays?: readonly string[]
  isAA?: boolean
}

type ImpactReport = {
  scopes: ScopedBlock[]
  /** Impacted `(suite/host)` pairs excluded by the `--agent` or `--suite` selection. */
  omittedHosts: string[]
  /** Changed files not present in any suite's esbuild dependency graph or case/replay folders. */
  uncoveredFiles: string[]
  /** Whether any bundled input or case/replay file changed between control and candidate. */
  hasAnyBundledChange: boolean
}

/**
 * Computes exact per-(suite, host) impact using esbuild metafiles for every suite and host (no hand-kept file lists),
 * plus per-case text/read/JSON diffs, reporting omitted hosts and uncovered changed files explicitly.
 */
export function detectCompareImpact(opts: DetectImpactOptions): ImpactReport {
  const cap = opts.cap ?? SENTINEL_CAP
  const without = opts.without ?? []
  const changed = opts.isAA ? new Set<string>() : changedFilesSince(opts.root, opts.controlSha)
  const esbuildBin = findEsbuild(opts.root)

  const modelMeta: Record<ModelAgent, Set<string>> = {
    claude: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...MODEL_ENTRY_IMPORTS, MODEL_HOST_FILE.claude]),
    codex: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...MODEL_ENTRY_IMPORTS, MODEL_HOST_FILE.codex]),
    agy: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...MODEL_ENTRY_IMPORTS, MODEL_HOST_FILE.agy]),
  }
  const agentMeta: Record<AgentName, Set<string>> = {
    claude: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [
      ...AGENT_ENTRY_IMPORTS,
      ...AGENT_HOST_IMPORTS.claude,
    ]),
    codex: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...AGENT_ENTRY_IMPORTS, ...AGENT_HOST_IMPORTS.codex]),
    omp: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...AGENT_ENTRY_IMPORTS, ...AGENT_HOST_IMPORTS.omp]),
    agy: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...AGENT_ENTRY_IMPORTS, ...AGENT_HOST_IMPORTS.agy]),
  }
  for (const h of ['claude', 'codex', 'agy'] as const) agentMeta[h].add('evals/probe.ts')

  const statusMeta: Record<ModelAgent, Set<string>> = {
    claude: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...STATUS_ENTRY_IMPORTS, MODEL_HOST_FILE.claude]),
    codex: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...STATUS_ENTRY_IMPORTS, MODEL_HOST_FILE.codex]),
    agy: unionMeta(esbuildBin, opts.root, opts.controlSrcDir, [...STATUS_ENTRY_IMPORTS, MODEL_HOST_FILE.agy]),
  }
  const statusLedgerMeta: Record<ModelAgent, Set<string>> = {
    claude: new Set([
      ...modelMeta.claude,
      ...unionMeta(esbuildBin, opts.root, opts.controlSrcDir, STATUS_LEDGER_EXTRA_IMPORTS),
    ]),
    codex: new Set([
      ...modelMeta.codex,
      ...unionMeta(esbuildBin, opts.root, opts.controlSrcDir, STATUS_LEDGER_EXTRA_IMPORTS),
    ]),
    agy: new Set([
      ...modelMeta.agy,
      ...unionMeta(esbuildBin, opts.root, opts.controlSrcDir, STATUS_LEDGER_EXTRA_IMPORTS),
    ]),
  }

  const allCoveredFiles = new Set<string>()
  for (const s of [
    ...Object.values(modelMeta),
    ...Object.values(agentMeta),
    ...Object.values(statusMeta),
    ...Object.values(statusLedgerMeta),
  ]) {
    for (const f of s) allCoveredFiles.add(f)
  }

  const changedHits = (files: ReadonlySet<string>) => [...changed].filter(f => files.has(f)).sort()
  const isCaseOrReplayFile = (f: string) =>
    (f.startsWith('evals/cases/') && f.endsWith('.json')) ||
    (f.startsWith('evals/agent-cases/') && f.endsWith('.json')) ||
    (f.startsWith('evals/replays/') && f.endsWith('.ts')) ||
    f === 'evals/status-replays.ts'

  const uncoveredFiles = [...changed].filter(f => !allCoveredFiles.has(f) && !isCaseOrReplayFile(f)).sort()
  const omittedHosts: string[] = []
  let hasAnyBundledChange = opts.isAA === true
  const blocks: ScopedBlock[] = []

  // Model suite (evaluate all model hosts so omitted hosts are reported accurately).
  const prevModelCases = opts.isAA
    ? new Map<string, string>()
    : gitCasesByName(opts.root, opts.controlSha, 'evals/cases')
  const directModel = opts.isAA
    ? []
    : opts.modelCases.filter(c => prevModelCases.get(c.name) !== JSON.stringify(c)).map(c => c.name)
  for (const agent of MODEL_AGENTS) {
    const hits = changedHits(modelMeta[agent])
    const sysChanged = !opts.isAA && opts.control.modelSystem(agent) !== opts.candidate.modelSystem(agent)
    const isSelected = opts.suites.includes('model') && opts.agents.includes(agent)
    if (hits.length > 0 || sysChanged || directModel.length > 0) hasAnyBundledChange = true
    if (!isSelected) {
      if (hits.length > 0 || sysChanged || directModel.length > 0) omittedHosts.push(`model/${agent}`)
      continue
    }
    const allNames = opts.modelCases.map(c => c.name)
    const reasons: string[] = []
    const impacted = new Set<string>(opts.isAA ? allNames : directModel)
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
      if (impacted.size < allNames.length) {
        let promptDiffs = 0
        for (const c of opts.modelCases) {
          if (impacted.has(c.name)) continue
          const a = opts.control.modelInputs(agent, c)
          const b = opts.candidate.modelInputs(agent, c)
          if (a.prompt !== b.prompt || a.system !== b.system || JSON.stringify(a.ledger) !== JSON.stringify(b.ledger)) {
            impacted.add(c.name)
            promptDiffs++
          }
        }
        if (promptDiffs > 0) {
          hasAnyBundledChange = true
          reasons.push(`${promptDiffs} prompt/input diff(s)`)
        }
      }
      if (directModel.length > 0) reasons.push(`${directModel.length} case JSON edit(s)`)
    }
    blocks.push(
      selectCompareScope({
        suite: 'model',
        agent,
        allNames,
        impactedNames: [...impacted],
        directCaseEdits: directModel,
        reasons,
        cap,
        explicitNames: opts.explicitCases,
      }),
    )
  }

  // Agent suite (evaluate all 4 agent hosts so omitted hosts are reported accurately).
  const prevAgentCases = opts.isAA
    ? new Map<string, string>()
    : gitCasesByName(opts.root, opts.controlSha, 'evals/agent-cases')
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
    const isSelected = opts.suites.includes('agent') && opts.agents.includes(agent)
    if (hits.length > 0 || textChanged || direct.length > 0) hasAnyBundledChange = true
    if (!isSelected) {
      if (hits.length > 0 || textChanged || direct.length > 0) omittedHosts.push(`agent/${agent}`)
      continue
    }
    const reasons: string[] = []
    const impacted = new Set<string>(opts.isAA ? allNames : direct)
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
      if (impacted.size < allNames.length) {
        let readDiffs = 0
        for (const cf of hostFiles) {
          if (impacted.has(cf.name)) continue
          const ctrlCase = opts.control.agentWithPrompt(cf)
          const candCase = opts.candidate.agentWithPrompt(cf)
          if (
            ctrlCase.prompt !== candCase.prompt ||
            JSON.stringify(opts.control.agentReadsFor(agent, ctrlCase, opts.isGuided)) !==
              JSON.stringify(opts.candidate.agentReadsFor(agent, candCase, opts.isGuided))
          ) {
            impacted.add(cf.name)
            readDiffs++
          }
        }
        if (readDiffs > 0) {
          hasAnyBundledChange = true
          reasons.push(`${readDiffs} reads/notes/press diff(s)`)
        }
      }
      if (direct.length > 0) reasons.push(`${direct.length} case JSON edit(s)`)
    }
    blocks.push(
      selectCompareScope({
        suite: 'agent',
        agent,
        allNames,
        impactedNames: [...impacted],
        directCaseEdits: direct,
        reasons,
        cap,
        explicitNames: opts.explicitCases,
      }),
    )
  }

  // Status suite (evaluate all 3 status hosts so omitted hosts are reported accurately).
  const directStatus = opts.isAA ? [] : directReplayEdits(opts.root, changed, opts.replays)
  for (const agent of MODEL_AGENTS) {
    const hits = changedHits(statusMeta[agent])
    const ledgerHits = changedHits(statusLedgerMeta[agent])
    const sysChanged =
      !opts.isAA && opts.control.statusSystem(agent, without) !== opts.candidate.statusSystem(agent, without)
    const embeddedChanged =
      !opts.isAA && (ledgerHits.length > 0 || opts.control.modelSystem(agent) !== opts.candidate.modelSystem(agent))
    const isSelected = opts.suites.includes('status') && opts.agents.includes(agent)
    const hasLedgerReplays = opts.replays.some(r => r.hasLedgerCalls)
    const anyHit = hits.length > 0 || sysChanged || (embeddedChanged && hasLedgerReplays) || directStatus.length > 0
    if (anyHit) hasAnyBundledChange = true
    if (!isSelected) {
      if (anyHit) omittedHosts.push(`status/${agent}`)
      continue
    }
    const allNames = opts.replays.map(r => r.name)
    const reasons: string[] = []
    const impacted = new Set<string>(opts.isAA ? allNames : directStatus)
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
      if (embeddedChanged) {
        const ledgerReplays = opts.replays.filter(r => r.hasLedgerCalls)
        if (ledgerReplays.length > 0) {
          reasons.push(`embedded Ledger changed (${ledgerReplays.length} replay(s))`)
          for (const r of ledgerReplays) impacted.add(r.name)
        }
      }
      if (impacted.size < allNames.length) {
        let probeDiffs = 0
        for (const r of opts.replays) {
          if (impacted.has(r.name)) continue
          const a = opts.control.statusProbeTexts(agent, r, without)
          const b = opts.candidate.statusProbeTexts(agent, r, without)
          if (JSON.stringify(a) !== JSON.stringify(b)) {
            impacted.add(r.name)
            probeDiffs++
          }
        }
        if (probeDiffs > 0) {
          hasAnyBundledChange = true
          reasons.push(`${probeDiffs} replay prompt diff(s)`)
        }
      }
      if (directStatus.length > 0) reasons.push(`${directStatus.length} replay edit(s)`)
    }
    blocks.push(
      selectCompareScope({
        suite: 'status',
        agent,
        allNames,
        impactedNames: [...impacted],
        directCaseEdits: directStatus,
        reasons,
        cap,
        explicitNames: opts.explicitReplays,
      }),
    )
  }

  return { scopes: blocks, omittedHosts, uncoveredFiles, hasAnyBundledChange }
}
