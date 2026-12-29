import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { INBOX_MODEL } from '../antigravity/src/inbox-model'
import { codexAsk, MODEL } from '../codex/src/update'
import { AWAY_SYSTEM } from '../core/domain/away-sentences'
import { run } from '../node-host/run'
import type { AwaySentence, CallKind } from '../types'
import { agyVersion } from './agy-agent'
import { startAgyRoute } from './agy-model'
import { AWAY_CASES } from './away-cases'
import type { AwayCase } from './away-cases'
import { playAway } from './away-play'
import { claudeAsInboxModel, CLAUDE_MODEL } from './claude-model'
import type { Answer } from './claude-model'
import { codexCli } from './codex-cli'
import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls, parseMaxCost } from './eval-budget'
import { bundleSha256 } from './eval-cli-check'
import { claudeModelMatches, isAuthOrQuotaError } from './eval-isolation'
import { earlierRuns, provenance, resultsPath, writeResults } from './eval-receipts'
import { finish, parallelCount, report, runCount, runJobs, selectCases } from './harness'
import type { Job, Run } from './harness'
import { limitMs, selectAgents } from './model-agents'
import type { Agent } from './model-agents'

const MIN = 0.75
/** A run never spends more than this, counting the calls out when it reaches `--max-cost`. */
const HARD_LIMIT_USD = 1
/**
 * More than one Sonnet run can cost here: `claude -p` makes four requests when a reply is cut at the output cap. A run that
 * reports no cost counts as this much.
 */
const CALL_CEILING_USD = 0.2

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'both' },
    runs: { type: 'string', default: '5' },
    case: { type: 'string', multiple: true },
    out: { type: 'string' },
    with: { type: 'string' },
    parallel: { type: 'string', default: '2' },
    'dry-run': { type: 'boolean', default: false },
    'max-calls': { type: 'string' },
    'max-cost': { type: 'string', default: '0.6' },
  },
})
const agents = selectAgents(values.agent)
const runs = runCount(values.runs)
const parallel = parallelCount(values.parallel) ?? 1
const cases = selectCases(
  AWAY_CASES.map(c => ({ ...c, checks: [c.checks] })),
  values.case,
).map(({ name }) => caseNamed(name))
const plannedCalls = agents.length * cases.length * runs
const maxCalls = values['max-calls'] === undefined ? plannedCalls + 10 : parseMaxCalls(values['max-calls'])
const maxCostUsd = parseMaxCost(values['max-cost'])
const mostUsd = maxCostUsd + parallel * CALL_CEILING_USD
if (mostUsd > HARD_LIMIT_USD) {
  console.error(
    `--max-cost ${maxCostUsd} with ${parallel} calls at once could spend $${mostUsd.toFixed(2)}, over $${HARD_LIMIT_USD}`,
  )
  process.exit(2)
}
if (values['dry-run']) {
  const notes = [`with the calls out when it stops, at most $${mostUsd.toFixed(2)}`]
  console.log(
    formatDryRun({
      suite: 'away',
      agents,
      cases: cases.length,
      runsPerCase: runs,
      plannedCalls,
      maxCalls,
      maxCostUsd,
      notes,
    }),
  )
  process.exit(0)
}

const REQUESTED: Record<Agent, string> = { claude: CLAUDE_MODEL, codex: MODEL, agy: INBOX_MODEL }
const CLIS: Record<Agent, string | (() => string | null)> = { claude: 'claude', codex: codexCli, agy: agyVersion }
const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
if (agents.includes('codex') && !existsSync(join(codexHome, 'auth.json'))) {
  console.error(`The Codex runs need a Codex sign-in in ${join(codexHome, 'auth.json')}, not the keyring`)
  process.exit(2)
}
const agy = agents.includes('agy') ? await startAgyRoute(AWAY_SYSTEM) : null
if (agy?.failure) {
  console.error(agy.failure)
  process.exit(agy.isIsolation ? 3 : 2)
}
const runnerSha = bundleSha256(process.argv[1])
const about = provenance('away', Object.fromEntries(agents.map(a => [a, CLIS[a]])), {
  AWAY_SYSTEM,
  cases: JSON.stringify(AWAY_CASES),
  models: JSON.stringify(REQUESTED),
  ...(runnerSha ? { grading: runnerSha } : {}),
})
const path = resultsPath(values.out, about)

type Result = Run & {
  answer: string | null
  shown: AwaySentence[]
}

const firstRuns = earlierRuns<Result>(values.with, about, path, agents, { runs, min: MIN, cases })
const codexData = mkdtempSync(join(tmpdir(), 'inbox-eval-'))
const askCodex = codexAsk(run, codexCli, codexData, codexHome, { strictHome: true, keepSignIn: false })

function caseNamed(name: string): AwayCase {
  const found = AWAY_CASES.find(c => c.name === name)
  if (found === undefined) throw new Error(`No case ${name}`)

  return found
}

async function ask(agent: Agent, prompt: string, system: string, kind: CallKind): Promise<Answer> {
  if (agent === 'claude') return claudeAsInboxModel(prompt, system)
  const heard: { error: string | null } = { error: null }
  const unmeasured = { model: null, outputTokens: null }
  if (agent === 'codex') {
    const text = await askCodex(prompt, system, kind, r => {
      if (r.error) heard.error = r.error
    })

    return { ...unmeasured, text, error: heard.error }
  }
  if (!agy?.ask) throw new Error('the agy route did not start')

  return { ...unmeasured, ...(await agy.ask(prompt, system, kind)) }
}

const planned = (agent: Agent, c: AwayCase, n: number): Result => ({
  agent,
  name: c.name,
  run: n,
  requested: REQUESTED[agent],
  model: null,
  answer: null,
  shown: [],
  error: null,
  failed: [],
  attempts: 1,
  earlier: [],
  durationMs: 0,
})

/** One call, made and applied by the code the hosts run. */
async function once(agent: Agent, c: AwayCase, n: number): Promise<Result> {
  const calls: { answer: Answer; ms: number }[] = []
  const played = await playAway(c, async (prompt, system, kind) => {
    const started = Date.now()
    const answer = await ask(agent, prompt, system, kind)
    calls.push({ answer, ms: Date.now() - started })

    return answer.text
  })
  const [call] = calls
  if (call === undefined) throw new Error(`${c.name}: no call ran`)
  const { answer, ms } = call
  const costUsd = agent === 'claude' ? (answer.costUsd ?? CALL_CEILING_USD) : null
  const base = { ...planned(agent, c, n), model: answer.model, answer: answer.text, costUsd }
  if (answer.text === null) {
    const isOutage = isAuthOrQuotaError(answer.error)

    return {
      ...base,
      error: answer.error ?? `${agent} gave no answer`,
      ...(isOutage ? { isOutage } : {}),
      ...(answer.isCut ? { repeatsOnRetry: true } : {}),
    }
  }
  if (agent === 'claude' && !claudeModelMatches(CLAUDE_MODEL, answer.model))
    return { ...base, error: `claude ran ${answer.model ?? 'an unknown model'}, not ${CLAUDE_MODEL}` }
  const limit = limitMs(agent, 'reply')
  const slow = ms > limit ? [`took ${Math.round(ms / 1000)} s, past the host's ${limit / 1000} s limit`] : []

  return { ...base, shown: played.shown, failed: [...played.failed, ...slow] }
}

const jobs: Job<Result>[] = cases.flatMap(c =>
  agents.flatMap(agent => {
    const graded = firstRuns.filter(r => r.agent === agent && r.name === c.name).length

    return Array.from({ length: runs - graded }, (_, n) => ({
      agent,
      go: () => once(agent, c, graded + n),
      unrun: (error: string) => ({ ...planned(agent, c, graded + n), error }),
    }))
  }),
)
const budget = new CallBudget(maxCalls, maxCostUsd)
const { results, stopped } = await runJobs(jobs, soFar => writeResults(path, about, soFar), 1, {
  budget,
  breaker: new HostCircuitBreaker(),
  parallel,
})
writeResults(path, about, results, stopped)
rmSync(codexData, { recursive: true, force: true })
agy?.remove()
const verdict = report(
  agents,
  cases.map(({ name }) => ({ name })),
  [...firstRuns, ...results],
  runs,
  MIN,
)
console.log(`Reported cost: $${budget.spentUsd.toFixed(2)}`)
finish(about, path, stopped, verdict)
