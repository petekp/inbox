import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { applyCatchUp, applyExchangeUpdate } from '../core/domain/ledger-update'
import { conversationRead } from '../core/domain/conversation'
import { parseReply } from '../core/domain/reply-parse'
import { buildPrompt, systemText } from '../core/domain/ledger-prompt'
import { screenText } from '../core/domain/inbox-text'
import { transcriptCatchUpPrompt } from '../core/domain/catch-up-text'
import type { Exchange, Ledger } from '../types'
import { run } from '../node-host/run'
import { codexAsk, MODEL } from '../codex/src/update'
import { INBOX_MODEL } from '../antigravity/src/inbox-model'
import { claudeAsInboxModel, CLAUDE_MODEL } from './claude-model'
import type { Answer } from './claude-model'
import { codexCli } from './codex-cli'
import { agyVersion } from './agy-agent'
import { agyCli } from './agy-cli'
import { preflightLine, startAgyRoute } from './agy-model'
import { claudeCallRecord, requestShapes, shapeLine } from './request-shape'
import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls } from './eval-budget'
import { bundleSha256, changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { claudeModelMatches, isAuthOrQuotaError } from './eval-isolation'
import { earlierRuns, provenance, resultsPath, sha256, writeResults } from './eval-receipts'
import { classifyLedgerOutcome, HOSTS, isOverLimitAnswer, limitMs, selectAgents } from './model-agents'
import type { Agent } from './model-agents'
import {
  finish,
  readBaselines,
  readCases,
  fileCode,
  gradingCode,
  report,
  runCount,
  runJobs,
  selectCases,
  stamp,
} from './harness'
import type { Job, Run, Stamps } from './harness'
import { failures, maskedAsks } from './model-checks'
import type { Check } from './model-checks'

type Case = {
  name: string
  about: string
  ledger: Partial<Ledger>
  exchange: Partial<Omit<Exchange, 'screen'>>
  /** What the inbox shows, built with `screenText` for each agent's host. Closed when left out. */
  screen?: { isOpen: boolean; tab?: string; isPage?: boolean }
  /** A conversation to catch the ledger up on, in place of the exchange's per-reply update. */
  catchUp?: string
  checks: Check[]
  min?: Partial<Record<Agent, number>>
}

const MIN = 0.75
const NOW = 100

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'both' },
    runs: { type: 'string', default: '8' },
    case: { type: 'string', multiple: true },
    out: { type: 'string' },
    'set-baseline': { type: 'boolean', default: false },
    with: { type: 'string' },
    cases: { type: 'string', default: 'evals/cases' },
    preflight: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'max-calls': { type: 'string' },
  },
})
const agents = selectAgents(values.agent)
const runs = runCount(values.runs)
const caseFiles = readCases<Case>(values.cases)
const cases: Case[] = selectCases(caseFiles.cases, values.case)
const plannedCalls = agents.length * cases.length * runs
const maxCalls = values['max-calls'] !== undefined ? parseMaxCalls(values['max-calls']) : plannedCalls * 3 + 1
if (values['dry-run']) {
  console.log(formatDryRun({ suite: 'model', agents, cases: cases.length, runsPerCase: runs, plannedCalls, maxCalls }))
  process.exit(0)
}
/** What reads each model's answer, applies it to the ledger and grades the result. */
const GRADING = gradingCode([
  'core/domain/ledger.ts',
  'core/domain/reply-parse.ts',
  'core/domain/ledger-update.ts',
  'evals/model-checks.ts',
])
const CALL: Record<Agent, string> = {
  claude: gradingCode(['evals/claude-model.ts']),
  codex: fileCode('codex/src/update.ts', ['MODEL', 'TIMEOUT_MS', 'OFF', 'modelHome', 'codexAsk']),
  agy: gradingCode(['evals/agy-model.ts']),
}
const REQUESTED: Record<Agent, string> = { claude: CLAUDE_MODEL, codex: MODEL, agy: INBOX_MODEL }
const ALL_AGENTS: Agent[] = ['claude', 'codex', 'agy']
/** Each agent's CLI, as `provenance` takes it. A run records only the CLIs it calls, so `--with` compares only those. */
const CLIS: Record<Agent, string | (() => string | null)> = { claude: 'claude', codex: codexCli, agy: agyVersion }
const cliSpecs = Object.fromEntries(
  agents.map(a => [a, a === 'agy' ? { cli: agyCli, version: agyVersion } : a === 'codex' ? codexCli : a]),
)
const cliBefore = snapshotClis(cliSpecs)
const agy = agents.includes('agy') ? await startAgyRoute(systemText(HOSTS.agy)) : null
const shapes = agents.includes('claude') ? await requestShapes(null) : null
const claudeCall = claudeCallRecord(shapes, true)
const caseInputs = Object.fromEntries(
  agents.flatMap(a =>
    cases.map(c => [
      `${a} ${c.name}`,
      sha256(JSON.stringify({ ledger: c.ledger, exchange: c.exchange, screen: c.screen, catchUp: c.catchUp })),
    ]),
  ),
)
const about = {
  ...provenance(
    'model',
    Object.fromEntries(agents.map(a => [a, CLIS[a]])),
    {
      'systemText claude': systemText(HOSTS.claude),
      'systemText codex': systemText(HOSTS.codex),
      'systemText agy': systemText(HOSTS.agy),
      prompts: JSON.stringify(caseFiles.cases.flatMap(c => ALL_AGENTS.map(a => inputs(a, c).prompt))),
      cases: caseFiles.text,
      models: JSON.stringify(REQUESTED),
      ...(claudeCall === null ? {} : { 'claude call': JSON.stringify(claudeCall) }),
      grading: [GRADING, CALL.claude, CALL.codex, CALL.agy].join('\0'),
    },
    { caseInputs, bundleSha: bundleSha256(process.argv[1]), cliHashes: cliBefore },
  ),
  agySession: agy?.settings ?? null,
  claudeCall,
}
const path = resultsPath(values.out, about)
const shapeFailure = shapes?.problems.join('; ') || null
const preflightFailure = agy?.failure || shapeFailure
if (values.preflight || preflightFailure) {
  agy?.remove()
  console.log(preflightLine(agents, agy))
  if (shapes) console.log(shapeLine(shapes))
  if (preflightFailure) writeResults(path, about, [], `preflight: ${preflightFailure}`)
  process.exit(preflightFailure ? (agy?.isIsolation || shapeFailure ? 3 : 2) : 0)
}
let firstRuns: Result[]
try {
  firstRuns = earlierRuns<Result>(values.with, about, path, agents)
} catch (e) {
  agy?.remove()
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(2)
}

const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
// Without auth.json, codexAsk runs the model in the person's own Codex home, where it reads their AGENTS.md.
if (agents.includes('codex') && !existsSync(join(codexHome, 'auth.json'))) {
  console.error(`The Codex runs need a Codex sign-in in ${join(codexHome, 'auth.json')}, not the keyring`)
  process.exit(2)
}
const codexData = mkdtempSync(join(tmpdir(), 'inbox-eval-'))
const askCodex = codexAsk(run, codexCli, codexData, codexHome, { strictHome: true, keepSignIn: false })

/**
 * `masked`: the asks of the update's NEW lines that never became an item, because the code took them for a repeat of a
 * closed item or an open one. For reading only: the checks see the ledger after the code.
 */
type Result = Run & {
  /** The ledger call's answer. */
  answer: string | null
  masked: string[]
  outputTokens: number | null
  /** The output tokens the call spent thinking, as the claude CLI reports them. Codex and agy report none. */
  thinkingTokens?: number | null
  inputTokens?: number | null
  cachedTokens?: number | null
  /** What the call cost in US dollars, as the claude CLI reports it. Codex and agy report none. */
  costUsd?: number | null
  /** How long the call took. The mod's limit applies to it. */
  ledgerMs?: number
  /** Whether the host runner stopped this call at its time limit. */
  isTimedOut?: boolean
}

/** The ledger and exchange a case starts from, and the system text and prompt the model reads. */
function inputs(agent: Agent, c: Case) {
  const ledger = upgradeLedger({ ...EMPTY, ...c.ledger } as Ledger)
  const ex: Exchange = {
    person: null,
    trigger: null,
    activity: [],
    reply: '',
    turn: ledger.turn,
    press: null,
    tasks: [],
    screen: screenText(
      HOSTS[agent],
      c.screen?.isOpen ?? false,
      c.screen?.tab === undefined ? null : { label: c.screen.tab, isPage: c.screen.isPage ?? false },
    ),
    ...c.exchange,
  }
  const host = HOSTS[agent]
  const prompt =
    c.catchUp === undefined ? buildPrompt(ledger, ex) : transcriptCatchUpPrompt(ledger, ex.screen, c.catchUp)

  return { ledger, ex, prompt, system: systemText(host) }
}

async function once(agent: Agent, c: Case, n: number): Promise<Result> {
  const { ledger, ex, prompt, system } = inputs(agent, c)
  const kind = { call: 'ledger', reads: c.catchUp === undefined ? 'reply' : 'catch-up', isRetry: false } as const
  const ask = async (input: string, system: string): Promise<Answer> => {
    if (agent === 'claude') return claudeAsInboxModel(input, system)
    if (agent === 'codex') {
      let codexError: string | null = null
      let codexTimedOut = false
      const text = await askCodex(input, system, kind, r => {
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
    if (!agy?.ask) throw new Error('the agy route did not start')
    const answer = await agy.ask(input, system, kind)
    return {
      text: answer.text,
      model: null,
      outputTokens: null,
      error: answer.error,
      ...(answer.isTimedOut ? { isTimedOut: true } : {}),
    }
  }
  const runInfo = { ...job(agent, c, n), attempts: 1, earlier: [], durationMs: 0 }
  const ledgerStarted = Date.now()
  const ledgerCall = await ask(prompt, system)
  const ledgerMs = Date.now() - ledgerStarted
  const { text: answer, model, outputTokens } = ledgerCall
  const base = {
    ...runInfo,
    model,
    answer,
    outputTokens,
    thinkingTokens: ledgerCall.thinkingTokens ?? null,
    inputTokens: ledgerCall.inputTokens ?? null,
    cachedTokens: ledgerCall.cachedTokens ?? null,
    costUsd: ledgerCall.costUsd ?? null,
    ledgerMs,
  }
  const limit = limitMs(agent, kind.reads)
  const rawError = ledgerCall.error ?? `${agent} gave no answer`
  if (answer === null && ledgerCall.isCut)
    return { ...base, error: rawError, failed: [], masked: [], repeatsOnRetry: true }
  const isOutage = answer === null && isAuthOrQuotaError(ledgerCall.error)
  const isTimedOut = Boolean(ledgerCall.isTimedOut)
  const outcome = classifyLedgerOutcome(answer, ledgerMs, limit, isOutage, isTimedOut)
  if (outcome === 'overLimit')
    return {
      ...base,
      ...(isTimedOut ? { isTimedOut: true } : {}),
      error: null,
      failed: [`took ${Math.round(ledgerMs / 1000)} s, past the host's ${limit / 1000} s limit`],
      masked: [],
    }
  if (outcome === 'outage' || outcome === 'error' || answer === null) {
    return {
      ...base,
      error: rawError,
      failed: [],
      masked: [],
      ...(outcome === 'outage' ? { isOutage: true } : {}),
    }
  }
  if (agent === 'claude' && !claudeModelMatches(CLAUDE_MODEL, model))
    return { ...base, error: `claude ran ${model ?? 'unknown model'}, not ${CLAUDE_MODEL}`, failed: [], masked: [] }
  const parsed = parseReply(answer, c.catchUp ?? ex)
  if (parsed === null) return { ...base, error: null, failed: ['no answer the mod can read'], masked: [] }
  const applied =
    c.catchUp === undefined
      ? applyExchangeUpdate(ledger, parsed, ex, NOW, NOW)
      : applyCatchUp(ledger, parsed, conversationRead(c.catchUp), NOW, NOW)
  const masked = maskedAsks(parsed, ledger, applied)

  return { ...base, error: null, failed: failures(ledger, applied, c.checks, masked), masked }
}

function job(agent: Agent, c: Case, n: number) {
  return { agent, name: c.name, run: n, requested: REQUESTED[agent] }
}

const budget = new CallBudget(maxCalls)
const breaker = new HostCircuitBreaker()
const jobs: Job<Result>[] = agents.flatMap(a =>
  cases.flatMap(c =>
    Array.from({ length: runs }, (_, n) => ({
      agent: a,
      go: () => once(a, c, n),
      unrun: (error: string): Result => ({
        ...job(a, c, n),
        model: null,
        answer: null,
        outputTokens: null,
        masked: [],
        error,
        failed: [],
        attempts: 1,
        earlier: [],
        durationMs: 0,
      }),
    })),
  ),
)
const { results, stopped } = await runJobs(jobs, so => writeResults(path, about, so), undefined, { budget, breaker })
const cliChanged = changedCliSnapshots(cliBefore, snapshotClis(cliSpecs))
for (const change of cliChanged) console.log(`CLI changed: ${change}`)
writeResults(path, about, results, stopped)
const judged = [...firstRuns, ...results]
const stamps: Stamps = Object.fromEntries(
  agents.flatMap(a =>
    cases.map(c => {
      const { prompt, system } = inputs(a, c)
      const settings = a === 'claude' ? [JSON.stringify(claudeCall)] : []

      return [`${a} ${c.name}`, stamp(c, [system, prompt], [GRADING, CALL[a], ...settings])]
    }),
  ),
)
const verdict = report(agents, cases, judged, runs, MIN, readBaselines(about.suite), stamps, (name, c, mine) => {
  const runs = mine as Result[]
  const masked = runs.reduce((sum, r) => sum + r.masked.length, 0)
  const agent = agents.find(a => a === name)
  if (agent === undefined) throw new Error(`the report named an agent this run did not select: ${name}`)
  const limit = limitMs(agent, c.catchUp === undefined ? 'reply' : 'catch-up')
  const slow = runs.filter(
    r => !r.error && isOverLimitAnswer(r.answer, r.ledgerMs ?? r.durationMs, limit, Boolean(r.isTimedOut)),
  ).length
  const notes = [
    masked > 0 ? `${masked} NEW lines dropped by the code` : '',
    slow > 0 ? `${slow} slower than the host's ${limit / 1000} s limit` : '',
  ].filter(Boolean)

  return notes.length > 0 ? `, ${notes.join(', ')}` : ''
})
rmSync(codexData, { recursive: true, force: true })
agy?.remove()
const finalVerdict = cliChanged.length > 0 && verdict === 'pass' ? 'not run' : verdict
finish(about, path, judged, stopped, finalVerdict, values['set-baseline'], stamps)
