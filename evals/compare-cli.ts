import { rmSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { GOAL_PARTS } from '../core/domain/status-prompt-goal'
import type { GoalPartId } from '../core/domain/status-prompt-goal'
import type { Agent as AgentName } from './agent-checks'
import { forgeReachProblem } from './agent-forge-reach'
import { codexHome, sandbox } from './agent-hosts'
import { realHcProblem } from './agent-path'
import { assertAgyOffersOnlyProbe } from './agy-agent'
import { codexCli } from './codex-cli'
import { assertCodexOffersOnlyProbe, codexEnv } from './codex-isolation'
import type { TrialTarget } from './compare-exec'
import type { ControlProbePaths } from './compare-export'
import { AGGREGATE_ALPHA, CONFIRM_ALPHA, CONFIRM_RUNS } from './compare-stats'
import type { evaluateCompare } from './compare-stats'
import { runCount } from './harness'
import { SENTINEL_CAP } from './impact-sentinels'
import type { CompareSuite } from './impact-sentinels'

const DEFAULT_OMP_MODEL = 'anthropic/claude-opus-5-5'
const DEFAULT_AGY_MODEL = 'gemini-4-neon-medium'

function parseList(raw: string[] | undefined): string[] | undefined {
  if (!raw || raw.length === 0) return undefined
  const out = raw
    .flatMap(item => item.split(','))
    .map(s => s.trim())
    .filter(Boolean)
  return out.length > 0 ? out : undefined
}

function parseSuites(raw: string): CompareSuite[] {
  if (raw === 'all') return ['model', 'agent', 'status']
  const list = raw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  const valid = new Set<CompareSuite>(['model', 'agent', 'status'])
  const out: CompareSuite[] = []
  for (const s of list) {
    if (!valid.has(s as CompareSuite)) throw new Error(`Unknown --suite ${s}. Use model, agent, status, or all.`)
    out.push(s as CompareSuite)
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
  const valid = new Set<AgentName>(['claude', 'codex', 'omp', 'agy'])
  for (const p of parts) {
    if (!valid.has(p as AgentName))
      throw new Error(`Unknown --agent ${raw}. Use claude, codex, omp, agy, both, or all.`)
  }
  return parts as AgentName[]
}

export function parseCompareArgs(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ref: { type: 'string' },
      aa: { type: 'boolean', default: false },
      suite: { type: 'string', default: 'all' },
      agent: { type: 'string', default: 'both' },
      runs: { type: 'string', default: '8' },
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

  const suites = parseSuites(values.suite)
  const agents = parseAgents(values.agent, suites)
  const without = (values.without?.split(',').filter(Boolean) ?? []) as GoalPartId[]
  const unknownParts = without.filter(id => !(id in GOAL_PARTS))
  if (unknownParts.length > 0)
    throw new Error(`Unknown --without ${unknownParts.join(', ')}. Use ${Object.keys(GOAL_PARTS).join(', ')}.`)

  return {
    isAA,
    refArg: refArg ?? '',
    suites,
    agents,
    stage1Runs: runCount(values.runs),
    confirmRuns: runCount(values['confirm-runs']),
    cap: runCount(values.cap),
    isGuided: !values['no-guidance'],
    noConfirm: values['no-confirm'],
    strictReview: values['strict-review'],
    dryRun: values['dry-run'],
    maxCallsArg: values['max-calls'],
    claudeModel: values['claude-model'],
    ompModel: values['omp-model'],
    agyModel: values['agy-model'],
    explicitCases: parseList(values.case),
    explicitReplays: parseList(values.replay),
    without,
    seed: values.seed !== undefined ? Number(values.seed) >>> 0 : Date.now() >>> 0,
    out: values.out,
  }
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
    } finally {
      rmSync(sb.dir, { recursive: true, force: true })
    }
  }
  if (agentTargets.some(t => t.host === 'agy')) {
    const sb = sandbox({ name: 'preflight', about: '', prompt: '', checks: [] }, 'agy', isGuided, headProbes.probe)
    try {
      await assertAgyOffersOnlyProbe(sb, headProbes.agyHook, agyModel)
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

/** Prints the aggregate CMH gate, Stage 2 confirmation table, hold regressions, and review flags. */
export function printCompareReport(
  summary: ReturnType<typeof evaluateCompare>,
  holdRegressions: readonly string[],
  opts: {
    totalCost: number
    budgetUsed: number
    budgetMax: number
    stopped: string | null
    strictReview: boolean
    outPath: string
    isDirty: boolean
  },
): void {
  console.log(`\nAggregate (host, suite) CMH gate (alpha = ${AGGREGATE_ALPHA}):`)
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
    console.log('\nStatus code hold regressions (candidate only):')
    for (const h of holdRegressions) console.log(`  x ${h}`)
  }
  if (summary.reviewFlags.length > 0) {
    console.log('\nWARNING — Review flags (unconfirmed regressions, never counted as pass):')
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
  console.log(`Verdict: ${summary.verdict}${reviewHint}`)
  console.log(`Results: ${opts.outPath}${opts.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
}
