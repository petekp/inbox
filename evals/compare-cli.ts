import { rmSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { GOAL_PARTS } from '../core/domain/status-prompt-goal'
import type { GoalPartId } from '../core/domain/status-prompt-goal'
import type { Agent as AgentName } from './agent-checks'
import type { CaseFile } from './agent-press'
import { forgeReachProblem } from './agent-forge-reach'
import { codexHome, sandbox } from './agent-hosts'
import { realHcProblem } from './agent-path'
import { assertAgyOffersOnlyProbe } from './agy-agent'
import { codexCli } from './codex-cli'
import { assertCodexOffersOnlyProbe, codexEnv } from './codex-isolation'
import type { TrialTarget } from './compare-exec'
import type { ControlProbePaths, LoadedSlice } from './compare-export'
import {
  AGGREGATE_ALPHA,
  CONFIRM_ALPHA,
  CONFIRM_RUNS,
  MAX_CONFIRM_CASES,
  minBlockableConfirmRuns,
  minFlaggableStage1Runs,
  STAGE1_RUNS,
} from './compare-stats'
import type { CaseCounts, evaluateCompare } from './compare-stats'
import { IsolationError } from './eval-errors'
import { runCount } from './harness'
import { SENTINEL_CAP } from './impact-sentinels'
import type { CompareSuite, ScopedBlock } from './impact-sentinels'
import type { Agent as ModelAgent } from './model-agents'
import type { Case as ModelCase } from './model-case'
import type { Replay } from './status-replay'

const DEFAULT_OMP_MODEL = 'anthropic/claude-opus-5-5'
const DEFAULT_AGY_MODEL = 'gemini-4-neon-medium'
export const DEFAULT_CALL_GUARD = 200

const SUITE_AGENTS: Record<CompareSuite, readonly AgentName[]> = {
  model: ['claude', 'codex', 'agy'],
  agent: ['claude', 'codex', 'omp', 'agy'],
  status: ['claude', 'codex', 'agy'],
}

function parseList(raw: string[] | undefined): string[] | undefined {
  if (!raw || raw.length === 0) return undefined
  const out = raw
    .flatMap(item => item.split(','))
    .map(s => s.trim())
    .filter(Boolean)
  if (out.length === 0) throw new Error('Selection flag cannot be empty')
  return out
}

function parseSuites(raw: string): CompareSuite[] {
  if (raw.trim() === '') throw new Error('Unknown --suite "". Use model, agent, status, or all.')
  if (raw === 'all') return ['model', 'agent', 'status']
  const list = raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  if (list.length === 0) throw new Error(`Unknown --suite ${JSON.stringify(raw)}. Use model, agent, status, or all.`)
  const valid = new Set<CompareSuite>(['model', 'agent', 'status'])
  const out: CompareSuite[] = []
  for (const s of list) {
    if (!valid.has(s as CompareSuite)) throw new Error(`Unknown --suite ${s}. Use model, agent, status, or all.`)
    if (!out.includes(s as CompareSuite)) out.push(s as CompareSuite)
  }
  return out
}

function parseAgents(raw: string, suites: readonly CompareSuite[]): AgentName[] {
  const hasAgent = suites.includes('agent')
  const map: Record<string, AgentName[]> = {
    both: ['claude', 'codex'],
    all: hasAgent ? ['claude', 'codex', 'omp', 'agy'] : ['claude', 'codex', 'agy'],
    claude: ['claude'],
    codex: ['codex'],
    omp: ['omp'],
    agy: ['agy'],
  }
  const preset = map[raw]
  if (preset) return preset
  const parts = raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  if (parts.length === 0)
    throw new Error(`Unknown --agent ${JSON.stringify(raw)}. Use claude, codex, omp, agy, both, or all.`)
  const valid = new Set<AgentName>(['claude', 'codex', 'omp', 'agy'])
  for (const p of parts) {
    if (!valid.has(p as AgentName))
      throw new Error(`Unknown --agent ${raw}. Use claude, codex, omp, agy, both, or all.`)
  }
  return [...new Set(parts as AgentName[])]
}

export function parseCompareArgs(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ref: { type: 'string' },
      aa: { type: 'boolean', default: false },
      suite: { type: 'string' },
      agent: { type: 'string', default: 'both' },
      runs: { type: 'string', default: String(STAGE1_RUNS) },
      'confirm-runs': { type: 'string', default: String(CONFIRM_RUNS) },
      cap: { type: 'string', default: String(SENTINEL_CAP) },
      case: { type: 'string', multiple: true },
      replay: { type: 'string', multiple: true },
      without: { type: 'string' },
      'no-guidance': { type: 'boolean', default: false },
      'no-confirm': { type: 'boolean', default: false },
      'strict-review': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'max-calls': { type: 'string' },
      'claude-model': { type: 'string', default: 'opus' },
      'omp-model': { type: 'string', default: DEFAULT_OMP_MODEL },
      'agy-model': { type: 'string', default: DEFAULT_AGY_MODEL },
      seed: { type: 'string' },
      out: { type: 'string' },
    },
  })

  const isAA = values.aa
  const refArg = values.ref ?? positionals[0]
  if (!isAA && !refArg) {
    throw new Error('Usage: ./scripts/eval.sh --compare <ref> [options]  (or --compare --aa for HEAD vs HEAD)')
  }
  if (isAA && refArg) {
    throw new Error('Pass either a control <ref> or --aa, not both.')
  }

  const explicitCases = parseList(values.case)
  const explicitReplays = parseList(values.replay)
  const suiteExplicit = values.suite !== undefined
  const suites = suiteExplicit
    ? parseSuites(values.suite ?? '')
    : explicitCases && !explicitReplays
      ? (['model', 'agent'] as CompareSuite[])
      : explicitReplays && !explicitCases
        ? (['status'] as CompareSuite[])
        : (['model', 'agent', 'status'] as CompareSuite[])

  const agents = parseAgents(values.agent, suites)
  const unsupported = agents.filter(a => !suites.some(s => SUITE_AGENTS[s].includes(a)))
  if (unsupported.length > 0) {
    throw new Error(`Suite(s) ${suites.join(', ')} do not run on agent(s): ${unsupported.join(', ')}.`)
  }
  if (explicitCases && !suites.includes('model') && !suites.includes('agent')) {
    throw new Error(`--case cannot be used with --suite ${suites.join(',')}; use --replay for status.`)
  }
  if (explicitReplays && !suites.includes('status')) {
    throw new Error(`--replay cannot be used with --suite ${suites.join(',')}; use --case for model/agent.`)
  }

  const without = (values.without?.split(',').filter(Boolean) ?? []) as GoalPartId[]
  const unknownParts = without.filter(id => !(id in GOAL_PARTS))
  if (unknownParts.length > 0)
    throw new Error(`Unknown --without ${unknownParts.join(', ')}. Use ${Object.keys(GOAL_PARTS).join(', ')}.`)

  const stage1Runs = runCount(values.runs)
  const confirmRuns = runCount(values['confirm-runs'])
  const noConfirm = values['no-confirm']
  const minS1 = minFlaggableStage1Runs()
  if (stage1Runs < minS1) {
    throw new Error(
      `--runs ${stage1Runs} is too small: even a 0% -> 100% failure cannot be flagged. Use at least --runs ${minS1}.`,
    )
  }
  const minS2 = minBlockableConfirmRuns()
  if (!noConfirm && confirmRuns < minS2) {
    throw new Error(
      `--confirm-runs ${confirmRuns} is too small: even a 0% -> 100% failure cannot confirm. Use at least --confirm-runs ${minS2}.`,
    )
  }

  return {
    isAA,
    refArg: refArg ?? '',
    suites,
    suiteExplicit,
    agents,
    stage1Runs,
    confirmRuns,
    cap: runCount(values.cap),
    isGuided: !values['no-guidance'],
    noConfirm,
    strictReview: values['strict-review'],
    dryRun: values['dry-run'],
    maxCallsArg: values['max-calls'],
    claudeModel: values['claude-model'],
    ompModel: values['omp-model'],
    agyModel: values['agy-model'],
    explicitCases,
    explicitReplays,
    without,
    seed: values.seed !== undefined ? Number(values.seed) >>> 0 : Date.now() >>> 0,
    out: values.out,
  }
}

/** Validates that every explicit `--case` and `--replay` name exists in the selected suites. */
export function validateExplicitNames(opts: {
  suites: readonly CompareSuite[]
  explicitCases?: readonly string[]
  explicitReplays?: readonly string[]
  modelNames: ReadonlySet<string>
  agentNames: ReadonlySet<string>
  replayNames: ReadonlySet<string>
}): void {
  if (opts.explicitCases) {
    const allowed = new Set<string>([
      ...(opts.suites.includes('model') ? opts.modelNames : []),
      ...(opts.suites.includes('agent') ? opts.agentNames : []),
    ])
    const unknown = opts.explicitCases.filter(n => !allowed.has(n))
    if (unknown.length > 0) {
      throw new Error(`Unknown --case name(s) in suite(s) ${opts.suites.join(', ')}: ${unknown.join(', ')}`)
    }
  }
  if (opts.explicitReplays) {
    const unknown = opts.explicitReplays.filter(n => !opts.replayNames.has(n))
    if (unknown.length > 0) {
      throw new Error(`Unknown --replay name(s): ${unknown.join(', ')}`)
    }
  }
}

/** Builds executable `(suite, host, target)` entries from scoped impact blocks. */
export function buildCompareTargets(
  scopes: readonly ScopedBlock[],
  modelCases: readonly ModelCase[],
  agentCaseFiles: readonly CaseFile[],
  replays: readonly Replay[],
): TrialTarget[] {
  const modelByName = new Map(modelCases.map(c => [c.name, c]))
  const agentByName = new Map(agentCaseFiles.map(c => [c.name, c]))
  const replayByName = new Map(replays.map(r => [r.name, r]))
  const targets: TrialTarget[] = []
  for (const s of scopes) {
    for (const name of s.selected) {
      if (s.suite === 'model') {
        const mc = modelByName.get(name)
        if (mc) targets.push({ suite: 'model', host: s.agent as ModelAgent, name, modelCase: mc })
      } else if (s.suite === 'agent') {
        const ac = agentByName.get(name)
        if (ac) targets.push({ suite: 'agent', host: s.agent as AgentName, name, agentCase: ac })
      } else {
        const rp = replayByName.get(name)
        if (rp) targets.push({ suite: 'status', host: s.agent as ModelAgent, name, replay: rp })
      }
    }
  }
  return targets
}

/** Deduplicates Stage 2 targets (mapping Status `replay::step::rule` strata back to unique `(host, replay)` runs). */
export function resolveConfirmTargets(
  flagged: readonly CaseCounts[],
  allTargets: readonly TrialTarget[],
): TrialTarget[] {
  const seen = new Set<string>()
  const out: TrialTarget[] = []
  for (const c of flagged) {
    const baseName = c.suite === 'status' ? (c.name.split('::')[0] ?? c.name) : c.name
    const key = `${c.suite}::${c.host}::${baseName}`
    if (seen.has(key)) continue
    seen.add(key)
    const match = allTargets.find(t => t.suite === c.suite && t.host === c.host && t.name === baseName)
    if (match) out.push(match)
  }
  return out
}

/** Runs agent-suite isolation preflights (no-hc, Codex probe-only, agy probe-only, fake forge reach). */
export async function runAgentComparePreflights(
  targets: readonly TrialTarget[],
  isGuided: boolean,
  headProbes: ControlProbePaths,
  agyModel: string,
): Promise<{ message: string; code: 2 | 3 } | null> {
  const agentTargets = targets.filter((t): t is Extract<TrialTarget, { suite: 'agent' }> => t.suite === 'agent')
  if (agentTargets.length === 0) return null
  const hcProb = realHcProblem()
  if (hcProb) return { message: hcProb, code: 3 }
  if (agentTargets.some(t => t.host === 'codex')) {
    const sb = sandbox({ name: 'preflight', about: '', prompt: '', checks: [] }, 'codex', isGuided, headProbes.probe)
    try {
      await assertCodexOffersOnlyProbe(codexCli, sb.work, codexEnv(sb.dir, codexHome(sb, isGuided)))
    } catch (e) {
      return { message: e instanceof Error ? e.message : String(e), code: e instanceof IsolationError ? 3 : 2 }
    } finally {
      rmSync(sb.dir, { recursive: true, force: true })
    }
  }
  if (agentTargets.some(t => t.host === 'agy')) {
    const sb = sandbox({ name: 'preflight', about: '', prompt: '', checks: [] }, 'agy', isGuided, headProbes.probe)
    try {
      await assertAgyOffersOnlyProbe(sb, headProbes.agyHook, agyModel)
    } catch (e) {
      return { message: e instanceof Error ? e.message : String(e), code: e instanceof IsolationError ? 3 : 2 }
    } finally {
      rmSync(sb.dir, { recursive: true, force: true })
    }
  }
  for (const shellHost of (['codex', 'omp', 'agy'] as const).filter(h =>
    agentTargets.some(t => t.host === h && Boolean(t.agentCase.forge)),
  )) {
    const prob = await forgeReachProblem(shellHost)
    if (prob) return { message: prob, code: 2 }
  }
  return null
}

/** Builds the candidate/control text input map hashed into the compare receipt provenance. */
export function buildCompareTextInputs(
  scopes: readonly ScopedBlock[],
  candidate: LoadedSlice['slice'],
  control: LoadedSlice['slice'],
  without: readonly GoalPartId[],
  claudeCall: unknown,
): Record<string, string> {
  const textInputs: Record<string, string> = {
    ...(claudeCall === null ? {} : { 'claude call': JSON.stringify(claudeCall) }),
  }
  for (const s of scopes) {
    if (s.selected.length === 0) continue
    if (s.suite === 'model') {
      const a = s.agent as ModelAgent
      textInputs[`candidate model system ${a}`] = candidate.modelSystem(a)
      textInputs[`control model system ${a}`] = control.modelSystem(a)
    } else if (s.suite === 'agent') {
      const a = s.agent as AgentName
      textInputs[`candidate agent guidance ${a}`] = candidate.agentGuidance(a)
      textInputs[`control agent guidance ${a}`] = control.agentGuidance(a)
    } else {
      const a = s.agent as ModelAgent
      textInputs[`candidate status system ${a}`] = candidate.statusSystem(a, without)
      textInputs[`control status system ${a}`] = control.statusSystem(a, without)
    }
  }
  return textInputs
}

/** Counts model calls required for one compare target across `runsPerArm` interleaved runs per arm. */
export function callsForTarget(t: TrialTarget, runsPerArm: number): number {
  const perRun =
    t.suite === 'status'
      ? t.replay.steps.filter(st => st.call && !(st.call.kind === 'reply' && st.call.answer !== undefined)).length +
        (t.replay.hasLedgerCalls ? t.replay.steps.filter(st => st.call?.kind === 'reply').length : 0)
      : 1
  return 2 * runsPerArm * perRun
}

/** Computes Stage 1, worst-case Stage 2 confirmation, and default call-budget caps for a compare run. */
export function planCompareCalls(
  targets: readonly TrialTarget[],
  stage1Runs: number,
  confirmRuns: number,
  noConfirm: boolean,
) {
  const stage1Calls = targets.reduce((n, t) => n + callsForTarget(t, stage1Runs), 0)
  const maxConfirmCalls = noConfirm
    ? 0
    : targets
        .map(t => callsForTarget(t, confirmRuns))
        .sort((a, b) => b - a)
        .slice(0, MAX_CONFIRM_CASES)
        .reduce((n, c) => n + c, 0)
  const maxPossibleCalls = stage1Calls + maxConfirmCalls
  return { stage1Calls, maxConfirmCalls, maxPossibleCalls, defaultMaxCalls: Math.ceil(maxPossibleCalls * 1.25) + 10 }
}

/** Prints the aggregate CMH gate, Stage 2 confirmation table, hold regressions, saturated replays, and review flags. */
export function printCompareReport(
  summary: ReturnType<typeof evaluateCompare>,
  holdRegressions: readonly string[],
  opts: {
    totalCost: number
    budgetUsed: number
    budgetMax: number
    stopped: string | null
    strictReview: boolean
    deferredCount: number
    outPath: string
    isDirty: boolean
  },
): void {
  console.log(`\nAggregate (host, suite) gate (alpha = ${AGGREGATE_ALPHA}):`)
  for (const b of summary.blocks) {
    const tag = b.isBlocked ? 'BLOCK' : 'ok'
    console.log(
      `  ${tag} ${b.suite}/${b.host}: cand ${b.candFails}/${b.candN} fails vs ctrl ${b.ctrlFails}/${b.ctrlN} (excess ${b.excessFails >= 0 ? '+' : ''}${b.excessFails.toFixed(2)}, exact p=${b.exactP.toFixed(4)})`,
    )
  }
  if (summary.confirmations.length > 0) {
    console.log(`\nStage 2 per-case confirmation (fresh trials only, alpha = ${CONFIRM_ALPHA.toFixed(4)}):`)
    for (const c of summary.confirmations) {
      const tag = c.isConfirmed ? 'BLOCK' : c.isComplete ? 'ok' : 'REVIEW'
      console.log(
        `  ${tag} ${c.suite}/${c.host}/${c.name}: cand ${c.candFails}/${c.candN} vs ctrl ${c.ctrlFails}/${c.ctrlN} (Fisher p=${c.exactP.toFixed(4)})`,
      )
    }
  }
  if (holdRegressions.length > 0) {
    console.log('\nStatus code hold regressions (candidate only, by host/replay/step/rule):')
    for (const h of holdRegressions) console.log(`  x ${h}`)
  }
  if (summary.reviewFlags.length > 0) {
    console.log('\nWARNING — Review flags (unconfirmed or unmeasured items, never counted as pass):')
    for (const f of summary.reviewFlags) {
      console.log(
        `  ? ${f.suite}/${f.host}/${f.name}: cand ${f.candFails}/${f.candN} vs ctrl ${f.ctrlFails}/${f.ctrlN} (${f.reason})`,
      )
    }
  }
  console.log(
    `\nClaude calls cost $${opts.totalCost.toFixed(2)} USD. Total calls reserved: ${opts.budgetUsed}/${opts.budgetMax}.`,
  )
  if (opts.stopped !== null) console.log(`Stopped: ${opts.stopped}`)
  const reviewHint =
    summary.verdict === 'review' && !opts.strictReview ? ' (advisory exit 0; pass --strict-review for exit 4)' : ''
  const verdictLine =
    summary.verdict === 'pass' && opts.deferredCount > 0
      ? `pass (sentinels only, ${opts.deferredCount} deferred)`
      : `${summary.verdict}${reviewHint}`
  console.log(`Verdict: ${verdictLine}`)
  console.log(`Results: ${opts.outPath}${opts.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
}
