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
import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls } from './eval-budget'
import { bundleSha256, changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { isAuthOrQuotaError } from './eval-isolation'
import { provenance, resultsPath, sha256, writeResults } from './eval-receipts'
import { HOSTS, limitMs } from './model-agents'
import type { Agent } from './model-agents'
import { claude, claudeAsInboxModel, CLAUDE_MODEL } from './claude-model'
import { codexCli } from './codex-cli'
import { runJobs } from './harness'
import type { Job, Run } from './harness'
import { factsText } from './status-facts'
import { judgePrompt, mistakeKind, pageMistakes, pageSetProblems, parseJudgeAnswer } from './status-judge'
import type { JudgePageSet, JudgeVerdict } from './status-judge'
import { judgeSystemText, readJudgePages } from './status-judge-text'
import { runReplay } from './status-replay'
import type { CallAnswer, ModelCall, Replay } from './status-replay'
import { statusSelection } from './status-selection'
import { blockingFailures, gradeReplay } from './status-grade'
import {
  checkpointProblem,
  holdFailures,
  isBlocking,
  knownFailing,
  layerLines,
  layerTests,
  passingUntils,
  reasks,
  stepName,
  unjudgedTargets,
} from './status-report'
import type { GradedCase, ReplayRun, StepRecord } from './status-report'
import type { CallKind } from '../types'

type RunRecord = Run & ReplayRun & { incompleteReason?: string | null }

const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()
const JUDGE_MODEL = 'opus'
const JUDGE_EFFORT = 'high'
/** A call that fails before the model answers is tried this many more times, from the same prompt. */
const CALL_RETRIES = 2
const CALL_RETRY_WAIT_MS = 10_000

const { values, agents, replays, runsOf } = statusSelection(process.argv.slice(2))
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
const judgeSets = values['judge-set'] === undefined ? [1, 2] : [Number(values['judge-set'])]
if (!judgeSets.every((n): n is JudgePageSet['set'] => n === 1 || n === 2))
  throw new Error(`Unknown --judge-set ${values['judge-set']}. Use 1 or 2.`)
const judgePages = values['judge-pages'] === undefined ? null : readJudgePages(values['judge-pages'], judgeSets)
const pageProblems = (judgePages ?? []).flatMap(pageSetProblems)
if (pageProblems.length > 0) throw new Error(`The judge's pages: ${pageProblems.join('; ')}`)

const judgeSystem = judgeSystemText(ROOT)
const isJudgeWritten = judgeSystem !== '' && !judgeSystem.startsWith('PLACEHOLDER')
const isJudging = values.judge || values['judge-pages'] !== undefined
if (isJudging && !isJudgeWritten)
  throw new Error("The judge's instructions in evals/status-judge/ are still a placeholder.")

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
const maxCalls =
  values['max-calls'] !== undefined ? parseMaxCalls(values['max-calls']) : agents.length * TOTAL_CALLS_MAX + 1
if (values['dry-run']) {
  const judgePagesCount = judgePages ? judgePages.reduce((n, s) => n + s.pages.length, 0) : 0
  const notes = [
    ...(judgePages === null && PLANNED_LEDGER_CALLS > 0
      ? [
          `includes ${agents.length * PLANNED_STATUS_CALLS} Status calls + ${agents.length * PLANNED_LEDGER_CALLS} embedded Ledger calls`,
        ]
      : []),
    ...(values.judge ? ['plus 1 Opus judge call per checkpoint step'] : []),
  ]
  console.log(
    formatDryRun({
      suite: judgePages !== null ? 'status-judge' : 'status',
      agents: judgePages !== null ? ['judge'] : agents,
      cases: judgePages !== null ? judgePagesCount : replays.length,
      plannedCalls: judgePages !== null ? judgePagesCount : agents.length * PLANNED_TOTAL_CALLS,
      maxCalls,
      notes: notes.length > 0 ? notes : undefined,
    }),
  )
  process.exit(0)
}

const isAgyCalled = agents.includes('agy') && judgePages === null
const isClaudeCalled = agents.includes('claude') || isJudging
const cliSpecs = Object.fromEntries(
  (judgePages !== null ? (['claude'] as const) : agents).map(a => [
    a,
    a === 'agy' ? { cli: agyCli, version: agyVersion } : a === 'codex' ? codexCli : a,
  ]),
)
const cliBefore = snapshotClis(cliSpecs)
const agy = isAgyCalled ? await startAgyRoute(statusSystemTexts.agy) : null
const shapes = isClaudeCalled
  ? await requestShapes(isJudging ? { model: JUDGE_MODEL, effort: JUDGE_EFFORT } : null)
  : null
const isStandInCalled = agents.includes('claude') && judgePages === null
const claudeCall = claudeCallRecord(shapes, isStandInCalled)
if (isJudging && shapes !== null && shapes.judge?.request == null)
  console.log("The judge's request was not captured, so the results file records it as null.")
const about = {
  ...provenance(
    values['judge-pages'] !== undefined ? 'status-judge' : 'status',
    { claude: 'claude', codex: codexCli, agy: agyVersion },
    {
      'status systemText': statusSystemTexts.claude,
      'status systemText codex': statusSystemTexts.codex,
      'status systemText agy': statusSystemTexts.agy,
      'systemText claude': systemText(HOSTS.claude),
      'systemText codex': systemText(HOSTS.codex),
      'systemText agy': systemText(HOSTS.agy),
      judge: judgeSystem,
      ...(judgePages === null ? {} : { 'judge pages': JSON.stringify(judgePages) }),
      models: JSON.stringify({ ...REQUESTED, judge: JUDGE_MODEL, judgeEffort: JUDGE_EFFORT }),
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

const budget = new CallBudget(maxCalls)
const breaker = new HostCircuitBreaker()

async function judge(
  input: Parameters<typeof judgePrompt>[0],
): Promise<{ answer: string | null; verdicts: JudgeVerdict[] | null; costUsd: number | null }> {
  const { text, costUsd = null } = await claude(judgePrompt(input), judgeSystem, JUDGE_MODEL, JUDGE_EFFORT)
  if (text === null) throw new Error('the judge gave no answer')

  return { answer: text, verdicts: parseJudgeAnswer(text), costUsd }
}

if (judgePages !== null) await checkJudge(judgePages)

/** Judges every page in the chosen sets, once, and prints each wrong verdict. Exits 0 only when every page was called right. */
async function checkJudge(sets: JudgePageSet[]): Promise<never> {
  type PageRun = Run & { set: number; answer: string | null; mistakes: string[]; costUsd: number | null }
  const jobs: Job<PageRun>[] = sets.flatMap(s =>
    s.pages.map(page => {
      const base = {
        agent: 'judge',
        name: page.id,
        run: 0,
        model: null,
        requested: JUDGE_MODEL,
        attempts: 1,
        earlier: [],
        durationMs: 0,
        set: s.set,
      }
      return {
        go: async () => {
          const { answer, verdicts, costUsd } = await judge(page)
          const mistakes = pageMistakes(page, verdicts)
          return { ...base, answer, mistakes, costUsd, error: null, failed: mistakes }
        },
        unrun: (error: string) => ({ ...base, answer: null, mistakes: [], costUsd: null, error, failed: [] }),
      }
    }),
  )
  const { results, stopped } = await runJobs(jobs, so => writeResults(path, about, so), undefined, { budget, breaker })
  writeResults(path, about, results, stopped)
  for (const s of sets) {
    const mine = results.filter(r => r.set === s.set)
    const right = mine.filter(r => !r.error && r.mistakes.length === 0)
    console.log(`Set ${s.set}: ${right.length} of ${s.pages.length} pages called right`)
    for (const r of mine.filter(x => x.error || x.mistakes.length > 0)) {
      const page = s.pages.find(p => p.id === r.name)!
      const why = r.error ?? r.mistakes.map(m => mistakeKind(page, m)).join('; ')
      console.log(`  x ${r.name}: ${why}`)
    }
  }
  const judgeCost = results.reduce((n, r) => n + (r.costUsd ?? 0), 0)
  console.log(`Judge calls cost ${judgeCost.toFixed(2)} US dollars.`)
  console.log(`Results: ${path}`)
  const isRight =
    results.length === sets.reduce((n, s) => n + s.pages.length, 0) &&
    results.every(r => !r.error && r.mistakes.length === 0)
  const hasMistakes = results.some(r => !r.error && r.mistakes.length > 0)
  const hasErrors = results.length < sets.reduce((n, s) => n + s.pages.length, 0) || results.some(r => r.error)
  process.exit(stopped !== null ? 3 : hasMistakes ? 1 : hasErrors ? 2 : isRight ? 0 : 2)
}

const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
// Without auth.json, codexAsk runs the model in the person's own Codex home, where it reads their AGENTS.md.
if (agents.includes('codex') && !existsSync(join(codexHome, 'auth.json'))) {
  console.error(`The Codex runs need a Codex sign-in in ${join(codexHome, 'auth.json')}, not the keyring`)
  process.exit(2)
}
const codexData = mkdtempSync(join(tmpdir(), 'inbox-eval-'))
const askCodex = codexAsk(run, codexCli, codexData, codexHome, { strictHome: true, keepSignIn: false })

class CutReplyError extends Error {}
class BudgetLimitError extends Error {}

const statusCalls: Record<Agent, number> = { claude: 0, codex: 0, agy: 0 }
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * The agent's model call. A call that gives nothing before the host's time limit failed outside the model, so it is
 * tried again from the same prompt, and then throws, so the run cannot be graded. One past the limit is the host's to
 * drop. A reply cut at the output cap throws at once, with no retry and whatever the time, since the mod applies it and
 * the stand-in cannot return it. Each Status call, a re-ask or a retry included, counts toward its model's
 * `STATUS_CALLS_MAX`.
 */
function modelCall(agent: Agent): ModelCall {
  const ask = async (
    prompt: string,
    system: string,
    kind: CallKind,
  ): Promise<CallAnswer & { error?: string | null; isCut?: boolean }> => {
    if (agent === 'claude') return claudeAsInboxModel(prompt, system)
    if (agent === 'codex') return { text: await askCodex(prompt, system, kind), model: null, outputTokens: null }
    if (!agy?.ask) throw new Error('the agy route did not start')
    const answer = await agy.ask(prompt, system, kind)
    return {
      text: answer.text,
      model: null,
      outputTokens: null,
      callMs: answer.callMs,
      ...(answer.error ? { error: answer.error } : {}),
    }
  }
  const once = async (prompt: string, system: string, kind: CallKind): Promise<CallAnswer> => {
    const started = Date.now()
    const answer = await ask(prompt, system, kind)
    const callMs = answer.callMs ?? Date.now() - started
    const limit = limitMs(agent, kind.reads)
    const isWithinTime = callMs <= limit
    if (answer.isCut) throw new CutReplyError(answer.error ?? `${agent}'s reply was cut at the output cap`)
    if (answer.text === null && isWithinTime) throw new Error(answer.error ?? `${agent} gave no answer`)

    return {
      ...answer,
      callMs,
      outcome: !isWithinTime
        ? answer.text === null
          ? 'timeout'
          : 'overLimit'
        : answer.text === null
          ? 'infraError'
          : 'delivered',
    }
  }

  return async (prompt, system, kind) => {
    for (let tries = 0; ; tries++) {
      if (kind.call === 'status' && ++statusCalls[agent] > STATUS_CALLS_MAX) throw overCap(agent)
      if (!budget.reserve(1)) throw new BudgetLimitError(`call budget exceeded (${budget.max} calls)`)
      try {
        return await once(prompt, system, kind)
      } catch (e) {
        if (
          e instanceof CutReplyError ||
          e instanceof BudgetLimitError ||
          tries >= CALL_RETRIES ||
          isAuthOrQuotaError(String(e))
        )
          throw e
        await wait(CALL_RETRY_WAIT_MS * (tries + 1))
      }
    }
  }
}

const overCap = (agent: Agent) => new Error(`${agent} reached ${STATUS_CALLS_MAX} Status calls`)

async function once(agent: Agent, replay: Replay, n: number): Promise<RunRecord> {
  if (statusCalls[agent] >= STATUS_CALLS_MAX) throw overCap(agent)
  const steps = await runReplay(replay, {
    agent,
    ask: modelCall(agent),
    system: statusSystemTexts[agent],
    hash: sha256,
  })
  const graded = gradeReplay(replay, steps)
  const records: StepRecord[] = []
  let previous: string | null = null
  let hadOpFailure = false
  for (const [i, s] of steps.entries()) {
    if (s.isOperationalFailure) hadOpFailure = true
    const record: StepRecord = {
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
      rules: graded[i]!,
    }
    if (values.judge && replay.steps[i]!.checkpoint && !hadOpFailure) {
      record.judge = await judge({ page: s.text, previous, facts: factsText(s.facts) })
      previous = s.text
    }
    records.push(record)
  }
  const failed = records.flatMap((r, i) =>
    blockingFailures(r.rules).map(x => `${stepName(replay, i)} ${x.rule}: ${x.failures.join('; ')}`),
  )
  const opStep = steps.find(s => s.isOperationalFailure)
  const error = checkpointProblem(replay, records, values.judge)
  const incompleteReason = opStep ? `operational failure at "${opStep.label}"` : null

  return {
    ...job(agent, replay, n),
    error,
    ...(incompleteReason ? { incompleteReason } : {}),
    ...(error && isAuthOrQuotaError(error) ? { isOutage: true } : {}),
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
const { results, stopped } = await runJobs(jobs, so => writeResults(path, about, so), 0, { breaker })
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
const tests = layerTests(cases, agents, values.judge)
for (const line of layerLines(tests)) console.log(line)
const isBlocked = tests.some(isBlocking)
const holds = holdFailures(cases)
console.log(`code holds: ${holds.length === 0 ? 'none failed' : `${holds.length} failed`}`)
for (const h of holds) console.log(`  x ${h}`)
const known = knownFailing(cases)
if (known.length > 0) console.log(`known failing: ${known.join('; ')}`)
const passing = passingUntils(cases)
if (passing.length > 0) console.log(`passed in every run, so its until may be stale: ${passing.join('; ')}`)
const unjudged = unjudgedTargets(cases, values.judge)
if (unjudged.length > 0) console.log(`needs --judge: ${unjudged.join(', ')}`)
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
console.log(`Results: ${path}${about.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
const isFailed = isBlocked || holds.length > 0
const hasIncomplete = ungraded.length > 0 || cliChanged.length > 0
if (isFailed && hasIncomplete)
  console.log('Both failing and ungraded runs occurred (exit 1 takes precedence over exit 2).')
process.exit(stopped !== null ? 3 : isFailed ? 1 : hasIncomplete ? 2 : 0)
