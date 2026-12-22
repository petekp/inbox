import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { CLAUDE_CODE, guidanceText, guidedCloseDescription, MAX_TOOL_DESCRIPTION } from '../core/domain/model-text'
import { CODEX } from '../codex/src/texts'
import { OMP } from '../omp/src/texts'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import { MODEL } from '../codex/src/update'
import { agentTools } from '../core/runtime/tools'
import { probeTools } from './probe-tools'
import { readsFor } from './agent-reads'
import { failures } from './agent-checks'
import type { Agent, Call, Case, Outcome } from './agent-checks'
import { guidance } from './agent-cli'
import { FORGE_SILENT, startFakeForge } from './agent-forge'
import { forgeReachProblem } from './agent-forge-reach'
import { claudeFlags, claudeIn, CODEX_FLAGS, codexHome, codexIn, codexSettings, sandbox } from './agent-hosts'
import type { Sandbox } from './agent-hosts'
import { codexCli } from './codex-cli'
import { realHcProblem, safeJoin } from './agent-path'
import { caseInputSha, withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { agyFlags, agyIn, agyVersion, assertAgyOffersOnlyProbe } from './agy-agent'
import { agyCli } from './agy-cli'
import { agyGuidance } from './agy-plugin'
import { ompFlags, ompIn } from './omp-agent'
import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls } from './eval-budget'
import { bundleSha256, changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { IsolationError } from './eval-errors'
import { isPathWithin } from './eval-isolation'
import { earlierRuns, provenance, resultsPath, writeResults } from './eval-receipts'
import { assertCodexOffersOnlyProbe, CODEX_ISOLATION_CONFIG, codexEnv } from './codex-isolation'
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

const MIN = 0.75
const OMP_MODEL = 'anthropic/claude-opus-5-5'
const AGY_MODEL = 'gemini-4-neon-medium'

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'both' },
    'claude-model': { type: 'string', default: 'opus' },
    'omp-model': { type: 'string', default: OMP_MODEL },
    'agy-model': { type: 'string', default: AGY_MODEL },
    runs: { type: 'string', default: '5' },
    case: { type: 'string', multiple: true },
    out: { type: 'string' },
    'set-baseline': { type: 'boolean', default: false },
    with: { type: 'string' },
    cases: { type: 'string', default: 'evals/agent-cases' },
    probe: { type: 'string' },
    'omp-probe': { type: 'string' },
    'no-guidance': { type: 'boolean', default: false },
    preflight: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'max-calls': { type: 'string' },
  },
})
const AGENTS: Record<string, Agent[]> = {
  both: ['claude', 'codex'],
  all: ['claude', 'codex', 'omp', 'agy'],
  claude: ['claude'],
  codex: ['codex'],
  omp: ['omp'],
  agy: ['agy'],
}
const selected = AGENTS[values.agent]
if (!selected) throw new Error(`Unknown --agent ${values.agent}. Use claude, codex, omp, agy, both or all.`)
const agents: Agent[] = selected
const runs = runCount(values.runs)
const caseFiles = readCases<CaseFile>(values.cases)
const allCases: Case[] = caseFiles.cases.map(withPrompt)
const cases: Case[] = selectCases(allCases, values.case)
/** The control run: every agent gets the tools and the inbox text, and none gets the guidance. */
const isGuided = !values['no-guidance']
const probeServer = values.probe ?? fileURLToPath(new URL('./probe.mjs', import.meta.url))
const ompProbe = values['omp-probe'] ?? fileURLToPath(new URL('./omp-probe.mjs', import.meta.url))
const agyHook = fileURLToPath(new URL('./agy-probe-hook.mjs', import.meta.url))

const CLAUDE_MODEL = values['claude-model']
const OMP_RUN_MODEL = values['omp-model']
const AGY_RUN_MODEL = values['agy-model']

const casesFor = (a: Agent) => cases.filter(c => c.agents?.includes(a) ?? true)

for (const a of agents) {
  if (casesFor(a).length === 0) {
    console.error(`No selected cases apply to agent ${a}`)
    process.exit(2)
  }
}

const plannedCalls = agents.reduce((sum, a) => sum + casesFor(a).length * runs, 0)
const maxCalls = values['max-calls'] !== undefined ? parseMaxCalls(values['max-calls']) : plannedCalls * 3 + 1
if (values['dry-run']) {
  const ompNote = agents.includes('omp') && !values.preflight ? ['includes 1 paid omp preflight call'] : []
  console.log(
    formatDryRun({
      suite: isGuided ? 'agent' : 'agent-no-guidance',
      agents,
      cases: cases.length,
      runsPerCase: runs,
      plannedCalls: plannedCalls + (ompNote.length > 0 ? 1 : 0),
      maxCalls,
      notes: ompNote,
    }),
  )
  process.exit(0)
}

const makeSandbox = (c: Case, agent: Agent, extraBin?: Record<string, string>) =>
  sandbox(c, agent, isGuided, probeServer, extraBin)
const ompRun = (c: Case, s: Sandbox) => ompIn(c, s, { model: OMP_RUN_MODEL, isGuided, probe: ompProbe })
const agyRun = (c: Case, s: Sandbox) => agyIn(c, s, { model: AGY_RUN_MODEL, isGuided, hook: agyHook })

async function runCase(c: Case, agent: Agent): Promise<Outcome> {
  const forge = c.forge ? startFakeForge(c.forge) : null
  const s = makeSandbox(c, agent, forge?.bin)
  try {
    const run = {
      claude: (x: Case, sb: Sandbox) => claudeIn(x, sb, CLAUDE_MODEL),
      codex: (x: Case, sb: Sandbox) => codexIn(x, sb, isGuided),
      omp: ompRun,
      agy: agyRun,
    }[agent]
    const base = await run(c, s)
    const finalSession = s.readFinalSession()
    const forgeCalls = forge?.calls()
    const isForgeSilent = base.error === null && base.raw.includes(FORGE_SILENT)
    const outcome: Outcome = {
      ...base,
      ...(isForgeSilent ? { error: FORGE_SILENT } : {}),
      ...(finalSession ? { finalSession } : {}),
      ...(forgeCalls ? { forgeCalls } : {}),
    }
    const images = Object.entries(c.files ?? {}).filter(
      (entry): entry is [string, { base64: string }] => typeof entry[1] !== 'string',
    )
    if (!images.length) return outcome
    const realWorkDir = realpathSync(s.work)
    const previewFiles = images
      .filter(([file, image]) => {
        const path = safeJoin(s.work, file)
        const stat = lstatSync(path, { throwIfNoEntry: false })
        return (
          stat?.isFile() &&
          !stat.isSymbolicLink() &&
          isPathWithin(realWorkDir, realpathSync(path)) &&
          readFileSync(path).equals(Buffer.from(image.base64, 'base64'))
        )
      })
      .map(([file]) => file)
    const shortPath = s.work.replace(/^\/private\/(var|tmp)\//, '/$1/')
    const workDir =
      shortPath !== s.work && existsSync(shortPath) && realpathSync(shortPath) === realWorkDir ? shortPath : s.work
    return { ...outcome, workDir, realWorkDir, previewFiles }
  } finally {
    forge?.close()
    rmSync(s.dir, { recursive: true, force: true })
  }
}

type Result = Run & { reply: string; calls: Call[]; raw: string; costUsd?: number | null }

/** An `IsolationError` is thrown on, so the whole run stops. */
async function once(agent: Agent, c: Case, n: number): Promise<Result> {
  const o = await runCase(c, agent).catch((e): Outcome => {
    if (e instanceof IsolationError) throw e

    return { reply: '', calls: [], error: String(e), model: null, raw: '' }
  })
  const failed = o.error ? [] : failures(o, c.checks, agent)

  return { ...o, ...job(agent, c, n), failed, attempts: 1, earlier: [], durationMs: 0 }
}

const REQUESTED: Record<Agent, string> = { claude: CLAUDE_MODEL, codex: MODEL, omp: OMP_RUN_MODEL, agy: AGY_RUN_MODEL }

function job(agent: Agent, c: Case, n: number) {
  return { agent, name: c.name, run: n, requested: REQUESTED[agent] }
}

async function assertOnlyCodexProbe() {
  if (!agents.includes('codex')) return
  const configCase = casesFor('codex').find(c => Object.keys(c.files ?? {}).some(f => f.split('/')[0] === '.codex'))
  if (configCase)
    throw new IsolationError(`${configCase.name} writes a .codex folder, which the preflight does not see`)
  const probe = makeSandbox({ name: 'preflight', about: '', prompt: '', checks: [] }, 'codex')
  try {
    await assertCodexOffersOnlyProbe(codexCli, probe.work, codexEnv(probe.dir, codexHome(probe, isGuided)))
  } finally {
    rmSync(probe.dir, { recursive: true, force: true })
  }
}

/** Checks, with no model call, that an agy run's home offers only the probe, and that its sign-in lists the model. */
async function assertOnlyAgyProbe() {
  if (!agents.includes('agy')) return
  const probe = makeSandbox({ name: 'preflight', about: '', prompt: '', checks: [] }, 'agy')
  try {
    await assertAgyOffersOnlyProbe(probe, agyHook, AGY_RUN_MODEL)
  } finally {
    rmSync(probe.dir, { recursive: true, force: true })
  }
}

/** One trivial omp run, which fails when the session offers any tool besides the probe's, or any MCP server's. */
async function assertOnlyOmpProbeSession() {
  if (!agents.includes('omp') || values.preflight) return
  const o = await runCase({ name: 'preflight', about: '', prompt: 'Reply with the word ok.', checks: [] }, 'omp')
  if (o.error) throw new IsolationError(`omp preflight failed: ${o.error}`)
}

if (isGuided && agents.includes('claude')) {
  guidance(CLAUDE_CODE)
  const closeDescription = guidedCloseDescription(
    CLAUDE_CODE,
    agentTools(CLAUDE_CODE).find(t => t.name === 'close')!.description,
  )
  if (closeDescription.length > MAX_TOOL_DESCRIPTION)
    throw new Error(
      `close's description is ${closeDescription.length} characters, and Claude Code sends ${MAX_TOOL_DESCRIPTION}`,
    )
}

const RUN_SETTINGS: Record<Agent, string[]> = {
  claude: [...claudeFlags(CLAUDE_MODEL), String(MAX_TOOL_DESCRIPTION)],
  codex: [
    ...CODEX_FLAGS,
    ...codexSettings(isGuided),
    ...CODEX_ISOLATION_CONFIG,
    fileCode('evals/codex-isolation.ts', ['codexEnv']),
  ],
  omp: [
    ...ompFlags(OMP_RUN_MODEL),
    fileCode('evals/eval-isolation.ts', ['HARNESS_FILES', 'HARNESS_NAMES', 'buildSandboxProfile']),
    fileCode('evals/agent-cli.ts', ['caseSandboxProfile', 'ompSandboxProfile']),
    fileCode('evals/omp-agent.ts', ['ompIn']),
  ],
  agy: [
    ...agyFlags(AGY_RUN_MODEL),
    fileCode('evals/agy-keychain.ts'),
    fileCode('evals/eval-isolation.ts', ['HARNESS_FILES', 'HARNESS_NAMES', 'buildSandboxProfile']),
    fileCode('evals/agent-cli.ts', ['caseSandboxProfile', 'agySandboxProfile']),
    fileCode('evals/agy-agent.ts', ['runStart']),
    fileCode('evals/agy-plugin.ts', ['agyRunStart']),
  ],
}
const GRADING =
  gradingCode(['evals/agent-checks.ts', 'evals/agent-forge.ts']) +
  fileCode('evals/agent-hosts.ts', ['sandbox']) +
  fileCode('evals/agent.ts', ['runCase'])
/** The stand-in inbox's own code, which carries the ledger from call to call and, in omp, delivers the guidance. */
const probeCode = (custom: string | undefined, path: string): string =>
  custom === undefined ? fileCode(path) : readFileSync(custom, 'utf8')
const PROBE_CODE: Record<Agent, string> = {
  claude: probeCode(values.probe, 'evals/probe.ts'),
  codex: probeCode(values.probe, 'evals/probe.ts'),
  omp: probeCode(values['omp-probe'], 'evals/omp-probe.ts'),
  agy: probeCode(values.probe, 'evals/probe.ts') + gradingCode(['evals/agy-probe-hook.ts']),
}
const ALL_AGENTS: Agent[] = ['claude', 'codex', 'omp', 'agy']
const cliSpecs = Object.fromEntries(
  agents.map(a => [a, a === 'agy' ? { cli: agyCli, version: agyVersion } : a === 'codex' ? codexCli : a]),
)
const cliBefore = snapshotClis(cliSpecs)
const caseInputs = Object.fromEntries(agents.flatMap(a => casesFor(a).map(c => [`${a} ${c.name}`, caseInputSha(c)])))
const about = provenance(
  isGuided ? 'agent' : 'agent-no-guidance',
  { claude: 'claude', codex: codexCli, omp: 'omp', agy: agyVersion },
  {
    ...Object.fromEntries(
      [CLAUDE_CODE, CODEX, OMP, ANTIGRAVITY].flatMap(host => [
        [`guidanceText ${host.agent}`, guidanceText(host)],
        [`tools ${host.agent}`, JSON.stringify(agentTools(host))],
        [`tools 0.3.0 ${host.agent}`, JSON.stringify(probeTools(host, '0.3.0'))],
      ]),
    ),
    'close description Claude': guidedCloseDescription(CLAUDE_CODE, ''),
    'guidance agy': agyGuidance(),
    cases: caseFiles.text,
    models: JSON.stringify(REQUESTED),
    reads: JSON.stringify(
      ALL_AGENTS.flatMap(a => allCases.filter(c => c.agents?.includes(a) ?? true).map(c => readsFor(a, c, isGuided))),
    ),
    grading: JSON.stringify([GRADING, RUN_SETTINGS, PROBE_CODE]),
  },
  { caseInputs, bundleSha: bundleSha256(process.argv[1]), cliHashes: cliBefore },
)
const path = resultsPath(values.out, about)
let firstRuns: Result[]
try {
  firstRuns = earlierRuns<Result>(values.with, about, path, agents)
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(2)
}
async function assertNoRealHc() {
  const problem = realHcProblem()
  if (problem) throw new IsolationError(problem)
}

/** Runs the stand-in forge from each selected agent's own sandbox, when a selected case needs it. */
async function assertForgeInReach() {
  const shellAgents = agents.filter(a => a !== 'claude').filter(a => casesFor(a).some(c => c.forge))
  const problems = await Promise.all(shellAgents.map(forgeReachProblem))
  const problem = problems.find(p => p !== null)
  if (problem) throw new Error(problem)
}

const runPreflights = async (): Promise<{ msg: string; code: 2 | 3 } | null> => {
  try {
    await Promise.all([assertNoRealHc(), assertOnlyCodexProbe(), assertOnlyAgyProbe(), assertForgeInReach()])
    await assertOnlyOmpProbeSession()
    return null
  } catch (e: unknown) {
    return { msg: `preflight: ${String(e)}`, code: e instanceof IsolationError ? 3 : 2 }
  }
}
const preflight = await runPreflights()
if (values.preflight) {
  const hasNoModelCheck = (a: Agent) => a === 'codex' || a === 'agy'
  const checked = agents.filter(hasNoModelCheck)
  const unchecked = agents.filter(a => !hasNoModelCheck(a))
  const passed = `preflight passed: hc, gh, glab refused${checked.map(a => `, ${a}`).join('')}`
  const none = unchecked.length > 0 ? `. ${unchecked.join(', ')}: no check that calls no model` : ''
  console.log(preflight?.msg ?? `${passed}${none}`)
  process.exit(preflight === null ? 0 : preflight.code)
}
const budget = new CallBudget(maxCalls)
const breaker = new HostCircuitBreaker()
const jobs: Job<Result>[] = agents.flatMap(a =>
  casesFor(a).flatMap(c =>
    Array.from({ length: runs }, (_, n) => ({
      agent: a,
      go: () => once(a, c, n),
      unrun: (error: string): Result => ({
        ...job(a, c, n),
        model: null,
        reply: '',
        calls: [],
        raw: '',
        error,
        failed: [],
        attempts: 1,
        earlier: [],
        durationMs: 0,
      }),
    })),
  ),
)
const { results, stopped } =
  preflight === null
    ? await runJobs(jobs, so => writeResults(path, about, so), undefined, { budget, breaker })
    : { results: [] as Result[], stopped: preflight.code === 3 ? preflight.msg : null }
if (preflight && preflight.code === 2) console.log(preflight.msg)
const cliChanged = preflight === null ? changedCliSnapshots(cliBefore, snapshotClis(cliSpecs)) : []
for (const change of cliChanged) console.log(`CLI changed: ${change}`)
writeResults(path, about, results, stopped)
const costs = results.flatMap(r => [r, ...(r.earlier as Result[])]).flatMap(r => (r.costUsd ? [r.costUsd] : []))
if (costs.length > 0)
  console.log(
    `Claude Code runs cost ${costs.reduce((n, c) => n + c, 0).toFixed(2)} US dollars over ${costs.length} calls.`,
  )
const judged = [...firstRuns, ...results]
const stamps: Stamps = Object.fromEntries(
  agents.flatMap(a =>
    casesFor(a).map(c => [
      `${a} ${c.name}`,
      stamp(c, readsFor(a, c, isGuided), [GRADING, PROBE_CODE[a], ...RUN_SETTINGS[a]]),
    ]),
  ),
)
const baselines = readBaselines(about.suite)
const verdicts = agents.map(a => report([a], casesFor(a), judged, runs, MIN, baselines, stamps))
const verdict = verdicts.includes('fail')
  ? 'fail'
  : verdicts.includes('not run') || cliChanged.length > 0 || preflight?.code === 2
    ? 'not run'
    : 'pass'
finish(about, path, judged, stopped, verdict, values['set-baseline'], stamps)
