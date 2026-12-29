import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { statusSystem } from '../core/domain/status-prompt'
import { GOAL_PARTS } from '../core/domain/status-prompt-goal'
import type { GoalPartId } from '../core/domain/status-prompt-goal'
import { systemText } from '../core/domain/ledger-prompt'
import { run } from '../node-host/run'
import { codexAsk, MODEL } from '../codex/src/update'
import { INBOX_MODEL } from '../antigravity/src/inbox-model'
import { agyVersion } from './agy-agent'
import { agyCli } from './agy-cli'
import { preflightLine, startAgyRoute } from './agy-model'
import { claudeCallRecord, requestShapes, shapeLine } from './request-shape'
import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls, parseMaxCost } from './eval-budget'
import { bundleSha256, changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { provenance, resultsPath, sha256, writeResults } from './eval-receipts'
import { HOSTS } from './model-agents'
import type { Agent } from './model-agents'
import { claudeAsInboxModel, CLAUDE_MODEL } from './claude-model'
import { codexCli } from './codex-cli'
import { runJobs } from './harness'
import type { Job, Run } from './harness'
import { judgeLines, unjudgedTargets } from './status-judge-report'
import { JUDGE_REQUEST, judgeCallsMax, judgeHandWritten, judgeRuns, judgeSaved } from './status-judge-run'
import { judgeSystemText } from './status-judge-text'
import { collectStatusRecords, createStatusModelCall } from './status-model-call'
import { runReplay } from './status-replay'
import type { CallAnswer, ModelCall, Replay } from './status-replay'
import { statusSelection } from './status-selection'
import { gradeReplay } from './status-grade'
import {
  holdFailures,
  isBlocking,
  knownFailing,
  layerLines,
  layerTests,
  noteLines,
  passingUntils,
  reasks,
  statusExitCode,
} from './status-report'
import type { GradedCase, ReplayRun } from './status-report'
import type { CallKind } from '../types'

type RunRecord = Run & ReplayRun & { incompleteReason?: string | null }

const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()
/** A call that fails before the model answers is tried this many more times, from the same prompt. */
const CALL_RETRIES = 2
const CALL_RETRY_WAIT_MS = 10_000

const { values, agents, replays, runsOf, parallel } = statusSelection(process.argv.slice(2))
if (values['judge-pages'] !== undefined) process.exit(await judgeHandWritten(values['judge-pages'], values, ROOT))
if (values['judge-saved'] !== undefined) process.exit(await judgeSaved(values['judge-saved'], values, ROOT))
const without = (values.without?.split(',') ?? []) as GoalPartId[]
const unknownParts = without.filter(id => !(id in GOAL_PARTS))
if (unknownParts.length > 0)
  throw new Error(`Unknown --without ${unknownParts.join(', ')}. Use ${Object.keys(GOAL_PARTS).join(', ')}.`)
/** Each agent's Status call system text: its host's, or a copy without the goal rules `--without` names. */
const statusSystemTexts: Record<Agent, string> = {
  claude: statusSystem(without, HOSTS.claude),
  codex: statusSystem(without, HOSTS.codex),
  agy: statusSystem(without, HOSTS.agy),
}
const REQUESTED: Record<Agent, string> = { claude: CLAUDE_MODEL, codex: MODEL, agy: INBOX_MODEL }
const judgeSystem = judgeSystemText(ROOT)

/** The Status calls one run of `replay` plans: one for each step with a call, except a step whose answer stands in for the model's. */
const plannedStatusCalls = (replay: Replay) =>
  replay.steps.filter(s => s.call && !(s.call.kind === 'reply' && s.call.answer !== undefined)).length
const plannedLedgerCalls = (replay: Replay) =>
  replay.hasLedgerCalls ? replay.steps.filter(s => s.call?.kind === 'reply').length : 0
/** The share of the planned calls a run may add for re-asks and retries, and the fewest it may add. */
const RETRY_SHARE = 0.25
const RETRY_FLOOR = 10
const PLANNED_STATUS_CALLS = replays.reduce((n, r) => n + plannedStatusCalls(r) * runsOf(r), 0)
const PLANNED_LEDGER_CALLS = replays.reduce((n, r) => n + plannedLedgerCalls(r) * runsOf(r), 0)
const PLANNED_TOTAL_CALLS = PLANNED_STATUS_CALLS + PLANNED_LEDGER_CALLS
const STATUS_CALLS_MAX = Math.max(
  Math.ceil(PLANNED_STATUS_CALLS * (1 + RETRY_SHARE)),
  PLANNED_STATUS_CALLS + RETRY_FLOOR,
)
const TOTAL_CALLS_MAX = Math.max(Math.ceil(PLANNED_TOTAL_CALLS * (1 + RETRY_SHARE)), PLANNED_TOTAL_CALLS + RETRY_FLOOR)
const PLANNED_JUDGE_CALLS = values.judge
  ? agents.length * replays.reduce((n, r) => n + r.steps.filter(s => s.checkpoint).length * runsOf(r), 0)
  : 0
const maxCalls =
  values['max-calls'] !== undefined
    ? parseMaxCalls(values['max-calls'])
    : agents.length * TOTAL_CALLS_MAX + 1 + (values.judge ? judgeCallsMax(PLANNED_JUDGE_CALLS) : 0)
const maxCostUsd = parseMaxCost(values['max-cost'])
if (values['dry-run']) {
  const notes = [
    ...(PLANNED_LEDGER_CALLS > 0
      ? [
          `includes ${agents.length * PLANNED_STATUS_CALLS} Status calls + ${agents.length * PLANNED_LEDGER_CALLS} embedded Ledger calls`,
        ]
      : []),
    ...(values.judge ? [`includes ${PLANNED_JUDGE_CALLS} Opus judge calls, one for each checkpoint page`] : []),
  ]
  console.log(
    formatDryRun({
      suite: 'status',
      agents,
      cases: replays.length,
      plannedCalls: agents.length * PLANNED_TOTAL_CALLS + PLANNED_JUDGE_CALLS,
      maxCalls,
      maxCostUsd,
      notes: notes.length > 0 ? notes : undefined,
    }),
  )
  process.exit(0)
}

const isAgyCalled = agents.includes('agy')
const isClaudeCalled = agents.includes('claude') || values.judge
const cliSpecs = Object.fromEntries(
  agents.map(a => [a, a === 'agy' ? { cli: agyCli, version: agyVersion } : a === 'codex' ? codexCli : a]),
)
const cliBefore = snapshotClis(cliSpecs)
const agy = isAgyCalled ? await startAgyRoute(statusSystemTexts.agy) : null
const shapes = isClaudeCalled ? await requestShapes(values.judge ? JUDGE_REQUEST : null) : null
const isStandInCalled = agents.includes('claude')
const claudeCall = claudeCallRecord(shapes, isStandInCalled)
if (values.judge && shapes !== null && shapes.judge?.request == null)
  console.log("The judge's request was not captured, so the results file records it as null.")
const about = {
  ...provenance(
    'status',
    { claude: 'claude', codex: codexCli, agy: agyVersion },
    {
      'status systemText': statusSystemTexts.claude,
      'status systemText codex': statusSystemTexts.codex,
      'status systemText agy': statusSystemTexts.agy,
      'systemText claude': systemText(HOSTS.claude),
      'systemText codex': systemText(HOSTS.codex),
      'systemText agy': systemText(HOSTS.agy),
      judge: judgeSystem,
      models: JSON.stringify({ ...REQUESTED, judge: JUDGE_REQUEST.model, judgeEffort: JUDGE_REQUEST.effort }),
      ...(claudeCall === null ? {} : { 'claude call': JSON.stringify(claudeCall) }),
      runner: readFileSync(process.argv[1]!, 'utf8'),
    },
    { bundleSha: bundleSha256(process.argv[1]), cliHashes: cliBefore },
  ),
  agySession: agy?.settings ?? null,
  claudeCall,
}
const path = resultsPath(values.out, about)
const shapeFailure = isStandInCalled ? shapes?.problems.join('; ') || null : null
const preflightFailure = agy?.failure || shapeFailure
if (values.preflight || preflightFailure) {
  agy?.remove()
  console.log(preflightLine(agents, agy))
  if (shapes && isStandInCalled) console.log(shapeLine(shapes))
  if (preflightFailure) writeResults(path, about, [], `preflight: ${preflightFailure}`)
  process.exit(preflightFailure ? (agy?.isIsolation || shapeFailure ? 3 : 2) : 0)
}

const budget = new CallBudget(maxCalls, maxCostUsd)
const breaker = new HostCircuitBreaker()

const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
// Without auth.json, codexAsk runs the model in the person's own Codex home, where it reads their AGENTS.md.
if (agents.includes('codex') && !existsSync(join(codexHome, 'auth.json'))) {
  console.error(`The Codex runs need a Codex sign-in in ${join(codexHome, 'auth.json')}, not the keyring`)
  process.exit(2)
}
const codexData = mkdtempSync(join(tmpdir(), 'inbox-eval-'))
const askCodex = codexAsk(run, codexCli, codexData, codexHome, { strictHome: true, keepSignIn: false })

const statusCalls: Record<Agent, number> = { claude: 0, codex: 0, agy: 0 }

function modelCall(agent: Agent): ModelCall {
  const ask = async (
    prompt: string,
    system: string,
    kind: CallKind,
  ): Promise<CallAnswer & { error?: string | null; isCut?: boolean }> => {
    if (agent === 'claude') return claudeAsInboxModel(prompt, system)
    if (agent === 'codex') {
      let codexError: string | null = null
      const text = await askCodex(prompt, system, kind, r => {
        if (r.error) codexError = r.error
      })
      return { text, model: null, outputTokens: null, ...(codexError ? { error: codexError } : {}) }
    }
    if (!agy?.ask) return { text: null, model: null, outputTokens: null, error: 'the agy route did not start' }
    const answer = await agy.ask(prompt, system, kind)
    return {
      text: answer.text,
      model: null,
      outputTokens: null,
      callMs: answer.callMs,
      ...(answer.error ? { error: answer.error } : {}),
    }
  }

  return createStatusModelCall({
    agent,
    ask,
    breaker,
    budget,
    statusCalls,
    statusCallsMax: STATUS_CALLS_MAX,
    callRetries: CALL_RETRIES,
    retryWaitMs: CALL_RETRY_WAIT_MS,
    wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  })
}

async function once(agent: Agent, replay: Replay, n: number): Promise<RunRecord> {
  if (statusCalls[agent] >= STATUS_CALLS_MAX)
    return {
      ...job(agent, replay, n),
      error: `${agent} reached ${STATUS_CALLS_MAX} Status calls`,
      failed: [],
      attempts: 1,
      earlier: [],
      durationMs: 0,
      steps: [],
    }
  const steps = await runReplay(replay, {
    agent,
    ask: modelCall(agent),
    system: statusSystemTexts[agent],
    hash: sha256,
  })
  const graded = gradeReplay(replay, steps)
  const { records, failed, incompleteReason } = collectStatusRecords({ replay, steps, graded, hash: sha256 })

  return {
    ...job(agent, replay, n),
    error: null,
    ...(incompleteReason ? { incompleteReason } : {}),
    failed,
    attempts: 1,
    earlier: [],
    durationMs: 0,
    steps: records,
  }
}

function job(agent: Agent, replay: Replay, n: number) {
  return { agent, name: replay.name, run: n, model: null, requested: REQUESTED[agent] }
}

const jobs: Job<RunRecord>[] = agents.flatMap(agent =>
  replays.flatMap(replay =>
    Array.from({ length: runsOf(replay) }, (_, n) => ({
      agent,
      go: () => once(agent, replay, n),
      unrun: (error: string): RunRecord => ({
        ...job(agent, replay, n),
        error,
        failed: [],
        attempts: 1,
        earlier: [],
        durationMs: 0,
        steps: [],
      }),
    })),
  ),
)
const { results, stopped } = await runJobs(jobs, so => writeResults(path, about, so), 0, { breaker, parallel })
const cliChanged = changedCliSnapshots(cliBefore, snapshotClis(cliSpecs))
for (const change of cliChanged) console.log(`CLI changed: ${change}`)
writeResults(path, about, results, stopped)
rmSync(codexData, { recursive: true, force: true })
agy?.remove()

const ungraded = agents.flatMap(agent =>
  replays.flatMap(replay => {
    const mine = results.filter(r => r.agent === agent && r.name === replay.name)
    const complete = mine.filter(r => !r.error && !r.incompleteReason).length
    if (complete === runsOf(replay)) return []
    return [
      `${agent} ${replay.name}: ${complete} of ${runsOf(replay)} runs completed cleanly`,
      ...mine.flatMap(r => {
        const why = r.error ?? r.incompleteReason
        return why ? [`  ${why}`] : []
      }),
    ]
  }),
)
const cases: GradedCase[] = replays.map(replay => ({
  replay,
  runs: results.filter(r => r.name === replay.name && !r.error),
}))
let judgedCases = cases
/** Judges the finished runs' saved pages after the rules are reported. Nothing here changes the exit code. */
async function judgeFinishedRuns(): Promise<void> {
  const judged = await judgeRuns(results, ROOT, budget, so => writeResults(path, about, so, stopped))
  writeResults(path, about, judged.runs, stopped)
  judgedCases = replays.map(replay => ({ replay, runs: judged.runs.filter(r => r.name === replay.name && !r.error) }))
  for (const line of judgeLines(judgedCases, agents)) console.log(line)
  console.log(`Judge calls cost ${judged.costUsd.toFixed(2)} US dollars.`)
  if (judged.stopped !== null) console.log(`Judging stopped: ${judged.stopped}`)
  if (judged.unjudged > 0)
    console.log(`To judge them: ./scripts/eval.sh --suite status --judge-saved ${path} --unjudged`)
}
const tests = layerTests(cases, agents)
for (const line of layerLines(tests)) console.log(line)
const isBlocked = tests.some(isBlocking)
const holds = holdFailures(cases)
console.log(`code holds: ${holds.length === 0 ? 'none failed' : `${holds.length} failed`}`)
for (const h of holds) console.log(`  x ${h}`)
for (const note of noteLines(cases, agents)) console.log(`note: ${note}`)
const known = knownFailing(cases)
if (known.length > 0) console.log(`known failing: ${known.join('; ')}`)
const passing = passingUntils(cases)
if (passing.length > 0) console.log(`passed in every run, so its until may be stale: ${passing.join('; ')}`)
for (const agent of agents) {
  const r = reasks(cases, agent)
  console.log(`${agent} re-asked ${r.reasked} of ${r.calls} Status calls for a readable answer`)
}
console.log('A target counts a failure on any piece; counting only the pieces its step changes is not built.')
for (const u of ungraded) console.log(`not graded: ${u}`)
const callCounts = agents.map(a => `${a} ${Math.min(statusCalls[a], STATUS_CALLS_MAX)} of ${STATUS_CALLS_MAX}`)
console.log(`Status calls: ${callCounts.join(', ')}`)
const callCosts = results.flatMap(r => r.steps.flatMap(s => s.calls.map(c => c.costUsd ?? 0)))
console.log(
  `Claude calls cost ${callCosts.reduce((n, c) => n + c, 0).toFixed(2)} US dollars. Codex and agy report no cost.`,
)
if (stopped !== null) console.log(`Stopped: ${stopped}`)
if (values.judge && stopped === null)
  await judgeFinishedRuns().catch(e => console.log(`Judging failed: ${e instanceof Error ? e.message : String(e)}`))
if (values.judge && stopped !== null)
  console.log(
    `Not judged, since the run stopped. To judge its saved pages: ./scripts/eval.sh --suite status --judge-saved ${path}`,
  )
const untested = unjudgedTargets(judgedCases)
if (untested.length > 0) console.log(`checks only the judge reads, not judged: ${untested.join(', ')}`)
console.log(`Results: ${path}${about.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
const isFailed = isBlocked || holds.length > 0
const hasIncomplete = ungraded.length > 0 || cliChanged.length > 0
if (isFailed && hasIncomplete)
  console.log('Both failing and ungraded runs occurred (exit 1 takes precedence over exit 2).')
process.exit(statusExitCode({ stopped, isFailed, hasIncomplete }))
