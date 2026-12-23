import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs'

import type { GoalPartId } from '../core/domain/status-prompt-goal'
import type { CallKind } from '../types'
import { failures as agentFailures } from './agent-checks'
import type { Agent as AgentName, Call, Outcome } from './agent-checks'
import { FORGE_SILENT, startFakeForge } from './agent-forge'
import { claudeIn, codexIn, sandbox } from './agent-hosts'
import { safeJoin } from './agent-path'
import type { CaseFile } from './agent-press'
import { agyIn } from './agy-agent'
import type { startAgyRoute } from './agy-model'
import { claudeAsInboxModel, CLAUDE_MODEL } from './claude-model'
import type { Answer } from './claude-model'
import type { ControlProbePaths } from './compare-export'
import type { ControlSlice } from './compare-slice'
import { interleaveArmPlan } from './compare-stats'
import type { Arm, CaseCounts } from './compare-stats'
import type { CallBudget, HostCircuitBreaker } from './eval-budget'
import { IsolationError } from './eval-errors'
import { claudeModelMatches, isAuthOrQuotaError, isPathWithin } from './eval-isolation'
import { sha256 } from './eval-receipts'
import { runJobs } from './harness'
import type { Job, Run } from './harness'
import { classifyLedgerOutcome, limitMs } from './model-agents'
import type { Agent as ModelAgent } from './model-agents'
import { NOW, type Case as ModelCase } from './model-case'
import { failures as modelFailures, formatIssues, maskedAsks } from './model-checks'
import { ompIn } from './omp-agent'
import { gradeReplay, tally } from './status-grade'
import { factsAfter, factsForPage } from './status-facts'
import type { Facts } from './status-facts'
import { collectStatusRecords, createStatusModelCall } from './status-model-call'
import { pageText } from './status-page-text'
import type { CallAnswer, ModelCall, Replay, StepResult } from './status-replay'
import { stepName } from './status-report'
import type { StepRecord } from './status-report'
import { piecesForPage } from './status-rule-helpers'

export type CompareTrial = Run & {
  suite: 'model' | 'agent' | 'status'
  stage: 'stage1' | 'confirm'
  arm: Arm
  costUsd?: number | null
  steps?: StepRecord[]
  answer?: string | null
  reply?: string
  calls?: Call[]
}

export type ExecContext = {
  candidate: { slice: ControlSlice; probes: ControlProbePaths | null }
  control: { slice: ControlSlice; probes: ControlProbePaths | null }
  askCodex: (
    prompt: string,
    system: string,
    kind: CallKind,
    report?: (r: { error?: string | null; process?: { timeoutMs?: number | null } }) => void,
  ) => Promise<string | null>
  agyRoute: Awaited<ReturnType<typeof startAgyRoute>> | null
  budget: CallBudget
  breaker: HostCircuitBreaker
  isGuided: boolean
  without: readonly GoalPartId[]
  claudeAgentModel: string
  ompModel: string
  agyAgentModel: string
  requested: Record<string, string>
  statusCalls: Record<ModelAgent, number>
  statusCallsMax: number
}

export type TrialTarget =
  | { suite: 'model'; host: ModelAgent; name: string; modelCase: ModelCase }
  | { suite: 'agent'; host: AgentName; name: string; agentCase: CaseFile }
  | { suite: 'status'; host: ModelAgent; name: string; replay: Replay }

const NO_JUDGE = async () => ({ answer: null, verdicts: null, costUsd: null })

async function askInboxModel(
  ctx: ExecContext,
  agent: ModelAgent,
  prompt: string,
  system: string,
  kind: CallKind,
): Promise<Answer> {
  if (agent === 'claude') return claudeAsInboxModel(prompt, system)
  if (agent === 'codex') {
    let codexError: string | null = null
    let codexTimedOut = false
    const text = await ctx.askCodex(prompt, system, kind, r => {
      if (r.error) codexError = r.error
      if (r.process?.timeoutMs != null) codexTimedOut = true
    })
    return {
      text,
      model: null,
      outputTokens: null,
      ...(codexError ? { error: codexError } : {}),
      ...(codexTimedOut ? { isTimedOut: true } : {}),
    }
  }
  if (!ctx.agyRoute?.ask) return { text: null, model: null, outputTokens: null, error: 'the agy route did not start' }
  const answer = await ctx.agyRoute.ask(prompt, system, kind)
  return {
    text: answer.text,
    model: null,
    outputTokens: null,
    error: answer.error,
    ...(answer.isTimedOut ? { isTimedOut: true } : {}),
  }
}

async function runModelTrial(
  ctx: ExecContext,
  arm: Arm,
  stage: 'stage1' | 'confirm',
  agent: ModelAgent,
  c: ModelCase,
  run: number,
): Promise<CompareTrial> {
  const slice = arm === 'candidate' ? ctx.candidate.slice : ctx.control.slice
  const { ledger, ex, prompt, system } = slice.modelInputs(agent, c)
  const kind = { call: 'ledger', reads: c.catchUp === undefined ? 'reply' : 'catch-up', isRetry: false } as const
  const started = Date.now()
  const call = await askInboxModel(ctx, agent, prompt, system, kind)
  const ms = Date.now() - started
  const base = {
    suite: 'model' as const,
    stage,
    arm,
    agent,
    name: c.name,
    run,
    model: call.model,
    requested: ctx.requested[`model:${agent}`] ?? agent,
    answer: call.text,
    costUsd: call.costUsd ?? null,
    attempts: 1,
    earlier: [] as object[],
    durationMs: ms,
  }
  const limit = limitMs(agent, kind.reads)
  const rawError = call.error ?? `${agent} gave no answer`
  if (call.text === null && call.isCut) return { ...base, error: rawError, failed: [], repeatsOnRetry: true }
  const isOutage = call.text === null && isAuthOrQuotaError(call.error)
  const isTimedOut = Boolean(call.isTimedOut)
  const outcome = classifyLedgerOutcome(call.text, ms, limit, isOutage, isTimedOut)
  if (outcome === 'overLimit')
    return {
      ...base,
      error: null,
      failed: [`took ${Math.round(ms / 1000)} s, past the host's ${limit / 1000} s limit`],
    }
  if (outcome === 'outage' || outcome === 'error' || call.text === null)
    return { ...base, error: rawError, failed: [], ...(outcome === 'outage' ? { isOutage: true } : {}) }
  if (agent === 'claude' && !claudeModelMatches(CLAUDE_MODEL, call.model))
    return { ...base, error: `claude ran ${call.model ?? 'unknown model'}, not ${CLAUDE_MODEL}`, failed: [] }

  const { parsed, applied } = slice.modelApply(ledger, call.text, c, ex, NOW)
  if (parsed === null || applied === null) return { ...base, error: null, failed: ['no answer the mod can read'] }
  const masked = maskedAsks(parsed, ledger, applied)
  const droppedLines = formatIssues(call.text, parsed, ledger)
  return { ...base, error: null, failed: modelFailures(ledger, applied, c.checks, masked, droppedLines) }
}

async function runAgentTrial(
  ctx: ExecContext,
  arm: Arm,
  stage: 'stage1' | 'confirm',
  agent: AgentName,
  cf: CaseFile,
  run: number,
): Promise<CompareTrial> {
  const side = arm === 'candidate' ? ctx.candidate : ctx.control
  const probes = side.probes
  if (!probes) throw new Error(`Missing agent probe paths for ${arm} arm`)
  const c = side.slice.agentWithPrompt(cf)
  const forge = c.forge ? startFakeForge(c.forge) : null
  const s = sandbox(c, agent, ctx.isGuided, probes.probe, forge?.bin)
  const baseJob = {
    suite: 'agent' as const,
    stage,
    arm,
    agent,
    name: c.name,
    run,
    requested: ctx.requested[`agent:${agent}`] ?? agent,
    attempts: 1,
    earlier: [] as object[],
    durationMs: 0,
  }
  try {
    let base: Outcome
    if (agent === 'claude') {
      base = await claudeIn(c, s, ctx.claudeAgentModel, { input: side.slice.agentMessage(c, 'claude') })
    } else if (agent === 'codex') {
      base = await codexIn(c, s, ctx.isGuided, {
        input: side.slice.agentMessage(c, 'codex'),
        guidance: side.slice.agentCodexGuidance(),
      })
    } else if (agent === 'omp') {
      base = await ompIn(c, s, { model: ctx.ompModel, isGuided: ctx.isGuided, probe: probes.ompProbe })
    } else {
      base = await agyIn(c, s, {
        model: ctx.agyAgentModel,
        isGuided: ctx.isGuided,
        hook: probes.agyHook,
        hookTexts: side.slice.agentAgyHookTexts(c, ctx.isGuided),
      })
    }
    const finalSession = s.readFinalSession()
    const forgeCalls = forge?.calls()
    const isForgeSilent = base.error === null && base.raw.includes(FORGE_SILENT)
    let outcome: Outcome = {
      ...base,
      ...(isForgeSilent ? { error: FORGE_SILENT } : {}),
      ...(finalSession ? { finalSession } : {}),
      ...(forgeCalls ? { forgeCalls } : {}),
    }
    const images = Object.entries(c.files ?? {}).filter(
      (entry): entry is [string, { base64: string }] => typeof entry[1] !== 'string',
    )
    if (images.length > 0) {
      const realWorkDir = realpathSync(s.work)
      const previewFiles = images
        .filter(([file, image]) => {
          const filePath = safeJoin(s.work, file)
          const stat = lstatSync(filePath, { throwIfNoEntry: false })
          return (
            stat?.isFile() &&
            !stat.isSymbolicLink() &&
            isPathWithin(realWorkDir, realpathSync(filePath)) &&
            readFileSync(filePath).equals(Buffer.from(image.base64, 'base64'))
          )
        })
        .map(([file]) => file)
      const shortPath = s.work.replace(/^\/private\/(var|tmp)\//, '/$1/')
      const workDir =
        shortPath !== s.work && existsSync(shortPath) && realpathSync(shortPath) === realWorkDir ? shortPath : s.work
      outcome = { ...outcome, workDir, realWorkDir, previewFiles }
    }
    const failed = outcome.error ? [] : agentFailures(outcome, c.checks, agent)
    return {
      ...baseJob,
      model: outcome.model,
      error: outcome.error,
      ...(outcome.isOutage ? { isOutage: true } : {}),
      reply: outcome.reply,
      calls: outcome.calls,
      costUsd: outcome.costUsd ?? null,
      failed,
    }
  } catch (e) {
    if (e instanceof IsolationError) throw e
    return { ...baseJob, model: null, error: String(e), failed: [] }
  } finally {
    forge?.close()
    rmSync(s.dir, { recursive: true, force: true })
  }
}

/**
 * Re-computes page text and authored facts using HEAD's `status-page-text`, `status-facts`, and `status-rule-helpers`
 * so both candidate and control Status arms are graded by HEAD's exact grader pipeline.
 */
function rehydrateStepsForHeadGrader(replay: Replay, rawSteps: readonly StepResult[]): StepResult[] {
  let facts: Facts = { ...replay.start.facts, changed: [] }
  return rawSteps.map((s, i) => {
    const step = replay.steps[i]
    const overview = s.session.ledger.overview
    const after = factsForPage(factsAfter(facts, step?.facts), overview?.goal?.text ?? null)
    facts = after
    return {
      ...s,
      text: pageText(s.page),
      facts: piecesForPage(after, overview ?? null),
    }
  })
}

async function runStatusTrial(
  ctx: ExecContext,
  arm: Arm,
  stage: 'stage1' | 'confirm',
  agent: ModelAgent,
  replay: Replay,
  run: number,
): Promise<CompareTrial> {
  const slice = arm === 'candidate' ? ctx.candidate.slice : ctx.control.slice
  const ask: ModelCall = createStatusModelCall({
    agent,
    ask: async (prompt, system, kind): Promise<CallAnswer & { error?: string | null; isCut?: boolean }> =>
      askInboxModel(ctx, agent, prompt, system, kind),
    breaker: ctx.breaker,
    budget: ctx.budget,
    statusCalls: ctx.statusCalls,
    statusCallsMax: ctx.statusCallsMax,
    callRetries: 2,
    retryWaitMs: 10_000,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  })
  const rawSteps = await slice.statusRunReplay(replay, {
    agent,
    ask,
    without: ctx.without,
    hash: sha256,
  })
  const steps = rehydrateStepsForHeadGrader(replay, rawSteps)
  const graded = gradeReplay(replay, steps)
  const { records, failed, error, incompleteReason } = await collectStatusRecords({
    agent,
    replay,
    steps,
    graded,
    isJudging: false,
    judge: NO_JUDGE,
    breaker: ctx.breaker,
  })
  const costUsd = records.flatMap(r => r.calls).reduce((sum, c) => sum + (c.costUsd ?? 0), 0)
  return {
    suite: 'status',
    stage,
    arm,
    agent,
    name: replay.name,
    run,
    model: records.flatMap(r => r.calls).find(c => c.model)?.model ?? null,
    requested: ctx.requested[`status:${agent}`] ?? agent,
    error,
    ...(incompleteReason ? { incompleteReason } : {}),
    ...(error && isAuthOrQuotaError(error) ? { isOutage: true } : {}),
    failed,
    costUsd,
    steps: records,
    attempts: 1,
    earlier: [],
    durationMs: 0,
  }
}

/** Runs interleaved candidate and control trials (or candidate-only for `--release`) for `targets`. */
export async function runInterleavedStage(
  ctx: ExecContext,
  targets: readonly TrialTarget[],
  runsPerArm: number,
  stage: 'stage1' | 'confirm',
  seed: number,
  onProgress: (results: CompareTrial[]) => void,
  opts?: { candidateOnly?: boolean },
): Promise<{ results: CompareTrial[]; stopped: string | null }> {
  const makeJobs = (subset: readonly TrialTarget[]): Job<CompareTrial>[] => {
    const schedule = opts?.candidateOnly
      ? subset.flatMap(item =>
          Array.from({ length: runsPerArm }, (_, armRun) => ({ item, arm: 'candidate' as const, armRun })),
        )
      : interleaveArmPlan(subset, runsPerArm, seed)
    return schedule.map(({ item, arm, armRun }) => ({
      agent: item.host,
      go: () => {
        if (item.suite === 'model') return runModelTrial(ctx, arm, stage, item.host, item.modelCase, armRun)
        if (item.suite === 'agent') return runAgentTrial(ctx, arm, stage, item.host, item.agentCase, armRun)
        return runStatusTrial(ctx, arm, stage, item.host, item.replay, armRun)
      },
      unrun: (error: string): CompareTrial => ({
        suite: item.suite,
        stage,
        arm,
        agent: item.host,
        name: item.name,
        run: armRun,
        model: null,
        requested: ctx.requested[`${item.suite}:${item.host}`] ?? item.host,
        error,
        failed: [],
        attempts: 1,
        earlier: [],
        durationMs: 0,
      }),
    }))
  }

  const nonStatusTargets = targets.filter(t => t.suite !== 'status')
  const statusTargets = targets.filter(t => t.suite === 'status')
  const combined: CompareTrial[] = []
  let stopped: string | null = null

  if (nonStatusTargets.length > 0) {
    const r = await runJobs(makeJobs(nonStatusTargets), partial => onProgress([...combined, ...partial]), 2, {
      budget: ctx.budget,
      breaker: ctx.breaker,
    })
    combined.push(...r.results)
    if (r.stopped !== null) stopped = r.stopped
  }

  // Status trials reserve per-call budget and retry inside createStatusModelCall, so runJobs uses retries=0 and no double budget reserve.
  if (stopped === null && statusTargets.length > 0) {
    const r = await runJobs(makeJobs(statusTargets), partial => onProgress([...combined, ...partial]), 0, {
      breaker: ctx.breaker,
    })
    combined.push(...r.results)
    if (r.stopped !== null) stopped = r.stopped
  }

  return { results: combined, stopped }
}

/**
 * Aggregates graded trial counts per stratum for one stage.
 * Model and agent emit one stratum per `(suite, host, case)`.
 * Status emits one stratum per `(host, replay, step, rule)` for every non-hold, non-`until` rule that had at least one
 * opportunity (`tally(r) !== null`), so a replay with one already-failing rule still measures every other rule/step.
 */
export function tallyTrials(targets: readonly TrialTarget[], trials: readonly CompareTrial[]): CaseCounts[] {
  const out: CaseCounts[] = []
  for (const t of targets) {
    const mine = trials.filter(
      r => r.suite === t.suite && r.agent === t.host && r.name === t.name && !r.error && !r.incompleteReason,
    )
    if (t.suite !== 'status') {
      const cand = mine.filter(r => r.arm === 'candidate')
      const ctrl = mine.filter(r => r.arm === 'control')
      out.push({
        suite: t.suite,
        host: t.host,
        name: t.name,
        candFails: cand.filter(r => r.failed.length > 0).length,
        candN: cand.length,
        ctrlFails: ctrl.filter(r => r.failed.length > 0).length,
        ctrlN: ctrl.length,
      })
      continue
    }

    const strata = new Map<string, CaseCounts>()
    for (const tr of mine) {
      if (!tr.steps) continue
      for (const [i, step] of tr.steps.entries()) {
        const sLabel = stepName(t.replay, i)
        const stepUntil = t.replay.steps[i]?.until
        for (const r of step.rules) {
          if (r.isHold || r.until !== null || stepUntil?.[r.rule]) continue
          const verdict = tally(r)
          if (verdict === null) continue
          const key = `${t.replay.name}::${sLabel}::${r.rule}`
          let counts = strata.get(key)
          if (!counts) {
            counts = { suite: 'status', host: t.host, name: key, candFails: 0, candN: 0, ctrlFails: 0, ctrlN: 0 }
            strata.set(key, counts)
          }
          if (tr.arm === 'candidate') {
            counts.candN++
            if (verdict === 'fail') counts.candFails++
          } else {
            counts.ctrlN++
            if (verdict === 'fail') counts.ctrlFails++
          }
        }
      }
    }
    for (const key of [...strata.keys()].sort()) {
      const c = strata.get(key)
      if (c) out.push(c)
    }
  }
  return out
}

/** Whether any selected `(suite, host, target)` had fewer than `expectedRuns` clean trials on either arm. */
export function hasIncompleteTargets(
  targets: readonly TrialTarget[],
  trials: readonly CompareTrial[],
  expectedRuns: number,
): boolean {
  return targets.some(t => {
    const mine = trials.filter(
      r => r.suite === t.suite && r.agent === t.host && r.name === t.name && !r.error && !r.incompleteReason,
    )
    const candN = mine.filter(r => r.arm === 'candidate').length
    const ctrlN = mine.filter(r => r.arm === 'control').length
    return candN < expectedRuns || ctrlN < expectedRuns
  })
}

/**
 * Detects deterministic Status code-hold regressions by `(host, replay, step, rule)` key — never run number or
 * wording — so a hold failing in both arms across different runs never blocks falsely.
 */
export function statusHoldRegressions(replays: readonly Replay[], trials: readonly CompareTrial[]): string[] {
  const statusTrials = trials.filter(t => t.suite === 'status' && !t.error && t.steps)
  if (statusTrials.length === 0) return []
  const replayByName = new Map(replays.map(r => [r.name, r]))
  const holdKeys = (arm: Arm): Set<string> => {
    const keys = new Set<string>()
    for (const t of statusTrials) {
      if (t.arm !== arm || !t.steps) continue
      const replay = replayByName.get(t.name)
      if (!replay) continue
      for (const [i, step] of t.steps.entries()) {
        for (const r of step.rules) {
          if (r.isHold && r.failures.length > 0) {
            keys.add(`${t.agent} ${replay.name} ${stepName(replay, i)} ${r.rule}`)
          }
        }
      }
    }
    return keys
  }
  const ctrlKeys = holdKeys('control')
  return [...holdKeys('candidate')].filter(k => !ctrlKeys.has(k)).sort()
}
