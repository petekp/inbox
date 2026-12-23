import type { GoalPartId } from '../core/domain/status-prompt-goal'
import type { Agent as AgentName } from './agent-checks'
import type { CaseFile } from './agent-press'
import { findEsbuild } from './compare-export'
import type { ControlSlice } from './compare-slice'
import {
  buildMetaGraph,
  changedFilesSince,
  directReplayEdits,
  gitCasesByName,
  HOST_TEXT_FILES,
  mergeGraphs,
  otherHostFiles,
  reachable,
} from './impact-graph'
import { selectCompareScope, SENTINEL_CAP } from './impact-sentinels'
import type { CompareSuite, ScopedBlock } from './impact-sentinels'
import type { Agent as ModelAgent } from './model-agents'
import type { Case as ModelCase } from './model-case'
import type { Replay } from './status-replay'

const MODEL_AGENTS: readonly ModelAgent[] = ['claude', 'codex', 'agy']
const AGENT_HOSTS: readonly AgentName[] = ['claude', 'codex', 'omp', 'agy']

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

/** Host/product files that can reach a model in production without being bundled into any eval suite. */
const NODE_HOST_MODEL_FILES = new Set([
  'node-host/run.ts',
  'node-host/detached-update.ts',
  'node-host/background.ts',
  'node-host/session-state.ts',
  'node-host/press-files.ts',
  'node-host/press-reads-file.ts',
  'node-host/preview-pages.ts',
  'node-host/question-history.ts',
  'node-host/status-record-files.ts',
])

function isProductModelFile(f: string): boolean {
  if (!/\.(?:ts|tsx)$/.test(f) || f.endsWith('.d.ts')) return false
  if (NODE_HOST_MODEL_FILES.has(f)) return true
  if (f === 'hooks/register.tsx') return true
  if (f.startsWith('hooks/mod/')) {
    return !/^hooks\/mod\/(?:mod-band\.tsx|mod-pane-|mod-ui|mod-drawn|mod-demo|mod-herdr|mod-ports|mod-local-presses|mod-command|mod-history|mod-publish|mod-summary|mod-plugin-files|mod-save|mod-session|mod-store|mod-load|mod-lifecycle|mod-upgrade|mod-old-fields|mod-consent|running-sessions)/.test(
      f,
    )
  }
  if (f.startsWith('codex/src/')) {
    return !/^codex\/src\/(?:tab|row-actions|list-input|demo|server-demo|diagnostics|server-herdr|server-companion|companion-listener)/.test(
      f,
    )
  }
  if (f.startsWith('omp/src/')) {
    return !/^omp\/src\/(?:panel|ask-form|theme|demo|commands|command-log|host-panel|host-herdr-ask)/.test(f)
  }
  if (f.startsWith('antigravity/src/')) {
    return !/^antigravity\/src\/(?:install-|terminal-status|presence|unread)/.test(f)
  }
  if (f.startsWith('core/domain/')) {
    return !/^core\/domain\/(?:clients|client-features|demo-delegates|press-labels|open-targets)/.test(f)
  }
  if (f.startsWith('core/runtime/')) {
    return !/^core\/runtime\/(?:clipboard-commands|command-store|history-store|remote-command-state|remote-viewers|session-registry)/.test(
      f,
    )
  }
  return false
}

type ImpactReport = {
  scopes: ScopedBlock[]
  omittedHosts: string[]
  uncoveredFiles: string[]
  uncoveredProductFiles: string[]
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

  const uncoveredSet = new Set(uncoveredFiles)
  const uncoveredProductFiles = [...changed]
    .filter(
      f =>
        !assignedBundled.has(f) &&
        !HEAD_SHARED_CALL_FILES.has(f) &&
        !uncoveredSet.has(f) &&
        !isCaseOrReplayFile(f) &&
        isProductModelFile(f),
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
        if (a.prompt !== b.prompt || JSON.stringify(a.ledger) !== JSON.stringify(b.ledger)) {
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
        isSharedTextEdit: sysChanged,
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
        const ctrlReads = opts.control.agentReadsFor(agent, ctrlCase, opts.isGuided).slice(2)
        const candReads = opts.candidate.agentReadsFor(agent, candCase, opts.isGuided).slice(2)
        if (ctrlCase.prompt !== candCase.prompt || JSON.stringify(ctrlReads) !== JSON.stringify(candReads)) {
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
        isSharedTextEdit: textChanged,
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
        const a = opts.control.statusProbeTexts(agent, r, without).slice(1)
        const b = opts.candidate.statusProbeTexts(agent, r, without).slice(1)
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
        isSharedTextEdit: sysChanged,
        reasons,
        cap,
        seed: (opts.seed ?? 1) ^ 0x303,
        explicitNames: opts.explicitReplays,
      }),
    )
  }

  const hasAnyRelevantChange =
    opts.isAA === true ||
    uncoveredProductFiles.length > 0 ||
    [...changed].some(f => allBundled.has(f) || isCaseOrReplayFile(f) || isEvalFile(f) || isModelReadOutsideSuites(f))

  return {
    scopes: blocks,
    omittedHosts,
    uncoveredFiles,
    uncoveredProductFiles,
    sharedCallCodeChanges,
    deletedCases,
    hasAnyChange: hasAnyRelevantChange,
  }
}
