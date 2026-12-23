import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { run } from '../node-host/run'
import { codexAsk, MODEL } from '../codex/src/update'
import { INBOX_MODEL } from '../antigravity/src/inbox-model'
import type { Agent as AgentName } from './agent-checks'
import type { CaseFile } from './agent-press'
import { agyVersion } from './agy-agent'
import { agyCli } from './agy-cli'
import { preflightLine, startAgyRoute } from './agy-model'
import { CLAUDE_MODEL } from './claude-model'
import { codexCli } from './codex-cli'
import {
  DEFAULT_CALL_GUARD,
  parseCompareArgs,
  printCompareReport,
  runAgentComparePreflights,
  validateExplicitNames,
} from './compare-cli'
import { runInterleavedStage, statusHoldRegressions, tallyTrials } from './compare-exec'
import type { CompareTrial, ExecContext, TrialTarget } from './compare-exec'
import { diffCallSettings, loadControlSlice, loadHeadSlice } from './compare-export'
import type { ControlProbePaths, LoadedSlice } from './compare-export'
import { evaluateCompare, MAX_CONFIRM_CASES, selectConfirmCandidates } from './compare-stats'
import type { CaseCounts, ReviewFlag } from './compare-stats'
import { CallBudget, HostCircuitBreaker, parseMaxCalls } from './eval-budget'
import { bundleSha256, changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { IsolationError } from './eval-errors'
import { provenance, resultsPath, writeResults } from './eval-receipts'
import { readCases } from './harness'
import { detectCompareImpact } from './impact'
import { formatImpactSummary } from './impact-sentinels'
import type { Agent as ModelAgent } from './model-agents'
import type { Case as ModelCase } from './model-case'
import { claudeCallRecord, requestShapes, shapeLine } from './request-shape'
import { REPLAYS } from './status-replays'
import type { Replay } from './status-replay'

const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()

async function main(): Promise<number> {
  let opts: ReturnType<typeof parseCompareArgs>
  try {
    opts = parseCompareArgs(process.argv.slice(2))
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    return 2
  }

  const headProbes: ControlProbePaths = {
    probe: fileURLToPath(new URL('./probe.mjs', import.meta.url)),
    ompProbe: fileURLToPath(new URL('./omp-probe.mjs', import.meta.url)),
    agyHook: fileURLToPath(new URL('./agy-probe-hook.mjs', import.meta.url)),
  }

  const modelCases = readCases<ModelCase>(join(ROOT, 'evals/cases')).cases
  const agentCaseFiles = readCases<CaseFile>(join(ROOT, 'evals/agent-cases')).cases
  const replays = REPLAYS

  try {
    validateExplicitNames({
      suites: opts.suites,
      explicitCases: opts.explicitCases,
      explicitReplays: opts.explicitReplays,
      modelNames: new Set(modelCases.map(c => c.name)),
      agentNames: new Set(agentCaseFiles.map(c => c.name)),
      replayNames: new Set(replays.map(r => r.name)),
    })
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    return 2
  }

  const candidate = loadHeadSlice(ROOT, headProbes)
  let control: LoadedSlice
  try {
    control = opts.isAA
      ? loadHeadSlice(ROOT, headProbes)
      : await loadControlSlice(ROOT, opts.refArg, { needAgentProbes: opts.suites.includes('agent') && !opts.dryRun })
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    return 2
  }

  let agyRoute: Awaited<ReturnType<typeof startAgyRoute>> | null = null
  let codexData: string | null = null

  try {
    // Refuse when host call settings differ between control and candidate (HEAD's settings run in both arms).
    const settingDiffs = opts.isAA ? [] : diffCallSettings(control.callSettings, candidate.callSettings)
    if (settingDiffs.length > 0) {
      console.error(
        'Refused compare: call settings differ between control and candidate (HEAD settings run in both arms):',
      )
      for (const d of settingDiffs) console.error(`  - ${d}`)
      return 2
    }

    const impact = detectCompareImpact({
      root: ROOT,
      controlSha: control.sha,
      controlSrcDir: control.srcDir,
      control: control.slice,
      candidate: candidate.slice,
      suites: opts.suites,
      agents: opts.agents,
      modelCases,
      agentCaseFiles,
      replays,
      isGuided: opts.isGuided,
      without: opts.without,
      cap: opts.cap,
      seed: opts.seed,
      explicitCases: opts.explicitCases,
      explicitReplays: opts.explicitReplays,
      isAA: opts.isAA,
    })
    const { scopes, omittedHosts, uncoveredFiles, sharedCallCodeChanges, deletedCases, hasAnyChange } = impact

    if (sharedCallCodeChanges.length > 0) {
      console.error('Refused compare: call code that HEAD supplies to both arms changed between control and candidate:')
      for (const f of sharedCallCodeChanges) console.error(`  - ${f}`)
      return 2
    }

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

    const callsPerReplay = (r: Replay) => {
      const status = r.steps.filter(st => st.call && !(st.call.kind === 'reply' && st.call.answer !== undefined)).length
      const ledger = r.hasLedgerCalls ? r.steps.filter(st => st.call?.kind === 'reply').length : 0
      return status + ledger
    }
    const callsForTarget = (t: TrialTarget, runsPerArm: number) =>
      2 * runsPerArm * (t.suite === 'status' ? callsPerReplay(t.replay) : 1)
    const stage1Calls = targets.reduce((n, t) => n + callsForTarget(t, opts.stage1Runs), 0)
    const maxConfirmCalls = opts.noConfirm
      ? 0
      : targets
          .map(t => callsForTarget(t, opts.confirmRuns))
          .sort((a, b) => b - a)
          .slice(0, MAX_CONFIRM_CASES)
          .reduce((n, c) => n + c, 0)
    const maxPossibleCalls = stage1Calls + maxConfirmCalls
    const defaultMaxCalls = Math.ceil(maxPossibleCalls * 1.25) + 10
    const maxCalls = opts.maxCallsArg !== undefined ? parseMaxCalls(opts.maxCallsArg) : defaultMaxCalls

    console.log(
      `Compare ${opts.isAA ? 'HEAD vs HEAD (--aa)' : `HEAD (${candidate.sha.slice(0, 9)}) vs ${control.ref} (${control.sha.slice(0, 9)})`}`,
    )
    for (const line of formatImpactSummary(scopes)) console.log(line)
    if (omittedHosts.length > 0) {
      console.log(`  impacted host(s) left out by --agent/--suite: ${omittedHosts.join(', ')}`)
    }
    for (const f of uncoveredFiles) {
      console.log(`  not covered by any eval suite: ${f}`)
    }
    if (deletedCases.length > 0) {
      console.log(`  deleted case(s): ${deletedCases.join(', ')}`)
    }
    console.log(
      `Planned calls: stage 1 = ${stage1Calls} (${opts.stage1Runs}/arm), stage 2 max confirm = ${maxConfirmCalls} (up to ${MAX_CONFIRM_CASES} cases x ${opts.confirmRuns}/arm), max possible = ${maxPossibleCalls} (budget cap ${maxCalls})`,
    )

    if (targets.length === 0) {
      if (opts.explicitCases || opts.explicitReplays) {
        console.error('Empty selection: none of the requested --case/--replay names apply to the selected suite/agent.')
        return 2
      }
      if (omittedHosts.length > 0) {
        console.error(
          `Not compared: selected suite/agent had 0 impacted targets, while other hosts were impacted (${omittedHosts.join(', ')}).`,
        )
        return 2
      }
      if (uncoveredFiles.length > 0 || deletedCases.length > 0) {
        const hint = opts.strictReview ? '' : ' (advisory exit 0; pass --strict-review for exit 4)'
        console.log(`Verdict: review (changed files are not covered by any eval suite)${hint}`)
        return opts.strictReview ? 4 : 0
      }
      if (!hasAnyChange) {
        console.log('Not compared: no input changed.')
        return 0
      }
      console.log('Not compared: no selected target impacted.')
      return 2
    }

    if (opts.dryRun) {
      console.log(
        `Dry run: compare (${opts.suites.join(',')}), ${targets.length} selected (suite,host,case) target(s), stage 1: ${stage1Calls} planned call(s), max possible: ${maxPossibleCalls} call(s), maxCalls cap: ${maxCalls}`,
      )
      return 0
    }

    if (maxPossibleCalls > DEFAULT_CALL_GUARD && opts.maxCallsArg === undefined) {
      console.error(
        `Refused to launch: max possible calls (${maxPossibleCalls}) exceeds the ${DEFAULT_CALL_GUARD}-call guard. Pass --max-calls ${maxCalls} to proceed, or narrow with --case/--runs/--no-confirm.`,
      )
      return 2
    }

    const activeHosts = [...new Set(targets.map(t => t.host))]
    const needsInboxClaude = targets.some(t => t.host === 'claude' && t.suite !== 'agent')
    const needsInboxAgy = targets.some(t => t.host === 'agy' && t.suite !== 'agent')
    const needsCodexInbox = targets.some(t => t.host === 'codex' && t.suite !== 'agent')

    const cliSpecs = Object.fromEntries(
      activeHosts.map(a => [a, a === 'agy' ? { cli: agyCli, version: agyVersion } : a === 'codex' ? codexCli : a]),
    )
    const cliBefore = snapshotClis(cliSpecs)
    agyRoute = needsInboxAgy ? await startAgyRoute(candidate.slice.modelSystem('agy')) : null
    const shapes = needsInboxClaude ? await requestShapes(null) : null
    const claudeCall = claudeCallRecord(shapes, needsInboxClaude)

    const requested: Record<string, string> = {
      'model:claude': CLAUDE_MODEL,
      'model:codex': MODEL,
      'model:agy': INBOX_MODEL,
      'status:claude': CLAUDE_MODEL,
      'status:codex': MODEL,
      'status:agy': INBOX_MODEL,
      'agent:claude': opts.claudeModel,
      'agent:codex': MODEL,
      'agent:omp': opts.ompModel,
      'agent:agy': opts.agyModel,
    }

    const textInputs: Record<string, string> = {
      ...(claudeCall === null ? {} : { 'claude call': JSON.stringify(claudeCall) }),
    }
    for (const s of scopes) {
      if (s.selected.length === 0) continue
      if (s.suite === 'model') {
        const a = s.agent as ModelAgent
        textInputs[`candidate model system ${a}`] = candidate.slice.modelSystem(a)
        textInputs[`control model system ${a}`] = control.slice.modelSystem(a)
      } else if (s.suite === 'agent') {
        const a = s.agent as AgentName
        textInputs[`candidate agent guidance ${a}`] = candidate.slice.agentGuidance(a)
        textInputs[`control agent guidance ${a}`] = control.slice.agentGuidance(a)
      } else {
        const a = s.agent as ModelAgent
        textInputs[`candidate status system ${a}`] = candidate.slice.statusSystem(a, opts.without)
        textInputs[`control status system ${a}`] = control.slice.statusSystem(a, opts.without)
      }
    }

    const compareMeta: Record<string, unknown> = {
      isAA: opts.isAA,
      controlRef: control.ref,
      controlSha: control.sha,
      candidateSha: candidate.sha,
      seed: opts.seed,
      stage1Runs: opts.stage1Runs,
      confirmRuns: opts.confirmRuns,
      cap: opts.cap,
      suites: opts.suites,
      agents: opts.agents,
      selected: scopes.map(s => ({ suite: s.suite, agent: s.agent, cases: s.selected })),
      omitted: scopes.map(s => ({ suite: s.suite, agent: s.agent, cases: s.omitted })),
      omittedHosts,
      uncoveredFiles,
      callSettings: candidate.callSettings,
      verdict: 'running',
    }

    const about = {
      ...provenance(
        'compare',
        Object.fromEntries(activeHosts.map(a => [a, a === 'agy' ? agyVersion : a === 'codex' ? codexCli : a])),
        textInputs,
        { bundleSha: bundleSha256(process.argv[1]), cliHashes: cliBefore },
      ),
      compare: compareMeta,
      agySession: agyRoute?.settings ?? null,
      claudeCall,
    }
    const outPath = resultsPath(opts.out, about)

    const shapeFailure = needsInboxClaude ? shapes?.problems.join('; ') || null : null
    const preflightFailure = agyRoute?.failure || shapeFailure
    if (preflightFailure) {
      console.log(
        preflightLine(
          activeHosts.filter((a): a is ModelAgent => a !== 'omp'),
          agyRoute,
        ),
      )
      if (shapes) console.log(shapeLine(shapes))
      compareMeta.verdict = agyRoute?.isIsolation || shapeFailure ? 'stopped' : 'incomplete'
      writeResults(outPath, about, [], `preflight: ${preflightFailure}`)
      return agyRoute?.isIsolation || shapeFailure ? 3 : 2
    }

    const agentPreflight = await runAgentComparePreflights(targets, opts.isGuided, headProbes, opts.agyModel)
    if (agentPreflight) {
      compareMeta.verdict = agentPreflight.code === 3 ? 'stopped' : 'incomplete'
      if (agentPreflight.code === 3) writeResults(outPath, about, [], `preflight: ${agentPreflight.message}`)
      console.error(agentPreflight.message)
      return agentPreflight.code
    }

    const codexHomeDir = process.env.CODEX_HOME || join(homedir(), '.codex')
    if (needsCodexInbox && !existsSync(join(codexHomeDir, 'auth.json'))) {
      console.error(`The Codex runs need a Codex sign-in in ${join(codexHomeDir, 'auth.json')}, not the keyring`)
      return 2
    }
    codexData = mkdtempSync(join(tmpdir(), 'inbox-compare-codex-'))
    const askCodex = codexAsk(run, codexCli, codexData, codexHomeDir, { strictHome: true, keepSignIn: false })

    const budget = new CallBudget(maxCalls)
    const breaker = new HostCircuitBreaker()
    const statusCalls: Record<ModelAgent, number> = { claude: 0, codex: 0, agy: 0 }
    const ctx: ExecContext = {
      candidate: { slice: candidate.slice, probes: candidate.probePaths },
      control: { slice: control.slice, probes: control.probePaths },
      askCodex,
      agyRoute,
      budget,
      breaker,
      isGuided: opts.isGuided,
      without: opts.without,
      claudeAgentModel: opts.claudeModel,
      ompModel: opts.ompModel,
      agyAgentModel: opts.agyModel,
      requested,
      statusCalls,
      statusCallsMax: maxCalls,
    }

    const allTrials: CompareTrial[] = []
    const saveProgress = (partial: CompareTrial[], stoppedSoFar: string | null = null) =>
      writeResults(outPath, about, [...allTrials, ...partial], stoppedSoFar)

    const stage1 = await runInterleavedStage(ctx, targets, opts.stage1Runs, 'stage1', opts.seed, p => saveProgress(p))
    allTrials.push(...stage1.results)
    let stopped = stage1.stopped

    const stage1Counts = tallyTrials(targets, stage1.results)
    const stage1Incomplete = stage1Counts.some(c => c.candN < opts.stage1Runs || c.ctrlN < opts.stage1Runs)
    const { confirm: toConfirm, overflow } = selectConfirmCandidates(stage1Counts, MAX_CONFIRM_CASES)

    const unconfirmedFlags: ReviewFlag[] = [
      ...overflow.map(c => ({
        ...c,
        reason: `flagged in Stage 1 (+${c.candFails - c.ctrlFails} excess fails) but exceeded top-${MAX_CONFIRM_CASES} confirmation cap`,
      })),
      ...scopes
        .filter(s => s.omittedDiffering.length > 0)
        .map(s => ({
          suite: s.suite,
          host: s.agent,
          name: `${s.omittedDiffering.length} differing case(s)`,
          candFails: 0,
          candN: 0,
          ctrlFails: 0,
          ctrlN: 0,
          reason: `${s.omittedDiffering.length} differing case(s) omitted by cap (${opts.cap})`,
        })),
      ...uncoveredFiles.map(f => ({
        suite: 'uncovered',
        host: '-',
        name: f,
        candFails: 0,
        candN: 0,
        ctrlFails: 0,
        ctrlN: 0,
        reason: 'changed file is not covered by any eval suite',
      })),
      ...deletedCases.map(c => ({
        suite: 'deleted',
        host: '-',
        name: c,
        candFails: 0,
        candN: 0,
        ctrlFails: 0,
        ctrlN: 0,
        reason: 'case was deleted relative to control',
      })),
    ]

    const confirmRunsData: (CaseCounts & { targetRuns: number; note?: string })[] = []
    let budgetExhausted = false

    if (stopped === null && toConfirm.length > 0) {
      if (opts.noConfirm) {
        for (const c of toConfirm) {
          unconfirmedFlags.push({
            ...c,
            reason: `flagged in Stage 1 (+${c.candFails - c.ctrlFails} excess fails); skipped by --no-confirm`,
          })
        }
      } else {
        const confirmTargets = toConfirm
          .map(c => targets.find(t => t.suite === c.suite && t.host === c.host && t.name === c.name))
          .filter((t): t is TrialTarget => t !== undefined)
        const neededConfirmCalls = confirmTargets.reduce((n, t) => n + callsForTarget(t, opts.confirmRuns), 0)
        const remainingCalls = Math.max(0, budget.max - budget.used)
        if (remainingCalls < neededConfirmCalls) {
          budgetExhausted = true
          for (const c of toConfirm) {
            unconfirmedFlags.push({
              ...c,
              reason: `confirmation budget exhausted (${remainingCalls} calls left, need ${neededConfirmCalls})`,
            })
          }
        } else {
          console.log(
            `Stage 2 confirmation: running ${opts.confirmRuns} fresh trials/arm on ${confirmTargets.map(t => `${t.suite}/${t.host}/${t.name}`).join(', ')}`,
          )
          const stage2 = await runInterleavedStage(
            ctx,
            confirmTargets,
            opts.confirmRuns,
            'confirm',
            opts.seed ^ 0x9e3779b9,
            p => saveProgress(p),
          )
          allTrials.push(...stage2.results)
          if (stage2.stopped !== null) stopped = stage2.stopped
          const s2Counts = tallyTrials(confirmTargets, stage2.results)
          if (stage2.results.some(r => r.error?.includes('call budget exceeded'))) budgetExhausted = true
          for (const c of s2Counts) confirmRunsData.push({ ...c, targetRuns: opts.confirmRuns })
        }
      }
    }

    const cliChanged = changedCliSnapshots(cliBefore, snapshotClis(cliSpecs))
    for (const change of cliChanged) console.log(`CLI changed: ${change}`)

    const holdRegressions = statusHoldRegressions(replays, allTrials)
    const summary = evaluateCompare({
      stage1Cases: stage1Counts,
      confirmRuns: confirmRunsData,
      unconfirmedFlags,
      hasHoldRegression: holdRegressions.length > 0,
      hasIncomplete: stage1Incomplete || cliChanged.length > 0,
      budgetExhausted,
      stopped,
      strictReview: opts.strictReview,
    })

    compareMeta.verdict = summary.verdict
    compareMeta.holdRegressions = holdRegressions
    writeResults(outPath, about, allTrials, stopped)

    printCompareReport(summary, holdRegressions, {
      totalCost: allTrials.reduce((sum, t) => sum + (t.costUsd ?? 0), 0),
      budgetUsed: budget.used,
      budgetMax: budget.max,
      stopped,
      strictReview: opts.strictReview,
      outPath,
      isDirty: about.isDirty,
    })
    return summary.exitCode
  } finally {
    if (codexData) rmSync(codexData, { recursive: true, force: true })
    agyRoute?.remove()
    control.cleanup()
  }
}

main()
  .then(code => process.exit(code))
  .catch(err => {
    const code = err instanceof IsolationError ? 3 : 2
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(code)
  })
