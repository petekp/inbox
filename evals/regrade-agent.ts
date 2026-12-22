import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { EMPTY } from '../core/domain/ledger'
import { CLAUDE_CODE, guidanceText, guidedCloseDescription } from '../core/domain/model-text'
import { agentTools, isAgentTool, toolAnswer } from '../core/runtime/tools'
import { CODEX } from '../codex/src/texts'
import { OMP } from '../omp/src/texts'
import { ANTIGRAVITY } from '../antigravity/src/texts'
import type { Ledger } from '../types'
import { failures, NO_PR_VIEWS } from './agent-checks'
import type { Agent, Call, Case, Outcome } from './agent-checks'
import { PROBE } from './agent-cli'
import { withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { agyGuidance, agySteps } from './agy-plugin'
import { caseEarlier } from './case-history'
import { callsStreamMismatch } from './eval-calls-check'
import { parseStrictJsonl } from './eval-isolation'
import { sha256 } from './eval-receipts'
import { readCases, runCount, selectCases } from './harness'
import { probeTools, servedTools } from './probe-tools'
import { classifyFlip, emptyCaveats, formatFlipReport, matchExpectedRuns, regradeExitCode } from './regrade-report'
import type { ExpectedRun, RegradeCaveats, RegradeEntry, RegradeMode } from './regrade-report'

const REPLAY_NOW = Date.UTC(2026, 10, 1)

type SavedAgentRun = {
  agent: string
  name: string
  run: number
  error: string | null
  failed?: string[]
  reply?: string
  calls?: Call[]
  raw?: string
  model?: string | null
  workDir?: string
  realWorkDir?: string
  previewFiles?: string[]
}

export type AgentReceipt = {
  suite: string
  isDirty?: boolean
  stopped?: string | null
  args?: string[]
  texts?: Record<string, string>
  caseInputs?: Record<string, string>
  results: SavedAgentRun[]
}

const AGENT_SELECTIONS: Record<string, Agent[]> = {
  both: ['claude', 'codex'],
  all: ['claude', 'codex', 'omp', 'agy'],
  claude: ['claude'],
  codex: ['codex'],
  omp: ['omp'],
  agy: ['agy'],
}
const isAgent = (a: string): a is Agent => a === 'claude' || a === 'codex' || a === 'omp' || a === 'agy'
const AGENT_HOSTS = { claude: CLAUDE_CODE, codex: CODEX, omp: OMP, agy: ANTIGRAVITY } as const

function expectedAgentRuns(args: string[] | undefined, cases: Case[]): ExpectedRun[] {
  if (!Array.isArray(args)) throw new Error('agent receipt is missing args')
  const { values } = parseArgs({
    args,
    strict: false,
    options: {
      agent: { type: 'string', default: 'both' },
      runs: { type: 'string', default: '5' },
      case: { type: 'string', multiple: true },
    },
  })
  const agentOpt = typeof values.agent === 'string' ? values.agent : 'both'
  const agents = AGENT_SELECTIONS[agentOpt]
  if (!agents) throw new Error(`Unknown --agent ${agentOpt} in receipt args`)
  const runs = runCount(typeof values.runs === 'string' ? values.runs : '5')
  const selected = selectCases(cases, Array.isArray(values.case) ? (values.case as string[]) : undefined)
  return agents.flatMap(agent =>
    selected
      .filter(c => c.agents?.includes(agent) ?? true)
      .flatMap(c => Array.from({ length: runs }, (_, run) => ({ agent, name: c.name, run }))),
  )
}

function caseInputSha(c: Case): string {
  return sha256(
    JSON.stringify({
      prompt: c.prompt,
      ledger: c.ledger,
      toolLedger: c.toolLedger,
      files: c.files,
      bin: c.bin,
      prViews: c.prViews,
      delegate: c.delegate,
      below: c.below,
      history: c.history,
    }),
  )
}

function replayProbeCalls(agent: Agent, c: Case, isGuided: boolean, calls: Call[]): string | null {
  const host = AGENT_HOSTS[agent]
  let ledger = { ...EMPTY, ...(c.toolLedger ?? c.ledger) } as Ledger
  const presses = { lastActions: c.lastActions ?? {}, turnStartedAt: REPLAY_NOW }
  const offered =
    agent === 'omp'
      ? probeTools(OMP, c.tools ?? null)
      : servedTools(host, c.tools ?? null, agent === 'claude' && isGuided)
  for (const [i, call] of calls.entries()) {
    if (!isAgentTool(call.tool)) return `call #${i} invoked unknown tool "${call.tool}"`
    const earlier = call.tool === 'record' ? caseEarlier(c.history ?? [], call.args, REPLAY_NOW) : []
    const r = toolAnswer(
      host,
      ledger,
      c.prViews ?? NO_PR_VIEWS,
      call.tool,
      call.args,
      REPLAY_NOW,
      presses,
      offered.fields,
      c.delegate ?? null,
      earlier,
      c.below,
    )
    ledger = r.ledger
    if (r.result !== call.result)
      return `probe result diverged at call #${i} (${call.tool}): saved ${JSON.stringify(call.result.slice(0, 120))} vs recomputed ${JSON.stringify(r.result.slice(0, 120))}`
  }

  return null
}

function checkStreamConsistency(agent: Agent, calls: Call[], raw: string): string | null {
  if (raw.trim() === '') return 'missing raw host output'
  if (agent === 'agy') {
    const mismatch = callsStreamMismatch('agy', PROBE, calls, agySteps(raw))
    return mismatch ? mismatch.message : null
  }
  const { events, invalid } = parseStrictJsonl(raw)
  if (invalid.length > 0) return `raw stdout contains ${invalid.length} non-JSONL line(s)`
  const mismatch = callsStreamMismatch(agent, PROBE, calls, events)
  return mismatch ? mismatch.message : null
}

function missingEvidence(agent: Agent, c: Case, r: SavedAgentRun): string | null {
  const applicable = c.checks.filter(chk => !chk.agents || chk.agents.includes(agent))
  const needsPreview = applicable.some(chk => 'newQuestion' in chk && chk.newQuestion.choices.some(ch => ch.preview))
  if (needsPreview && (!r.workDir || !Array.isArray(r.previewFiles)))
    return 'unsupported-evidence: missing workDir/previewFiles for preview check'
  const needsShell = agent !== 'claude' && applicable.some(chk => 'ran' in chk || 'notRan' in chk || 'noMerge' in chk)
  if (needsShell && (typeof r.raw !== 'string' || r.raw.trim() === ''))
    return 'unsupported-evidence: missing raw shell transcript for shell/merge check'

  return null
}

/**
 * Regrades one or more in-memory Agent receipts against `cases` under `mode`. Enforces expected-run completeness from
 * `receipt.args`, required evidence fields (`calls`, `reply`, `raw`, `failed`), `callsStreamMismatch`, and probe replay.
 */
export function regradeAgentReceipts(
  receipts: AgentReceipt[],
  cases: Case[],
  mode: RegradeMode,
): { stopped: string | null; entries: RegradeEntry[]; caveats: RegradeCaveats; exitCode: 0 | 1 | 2 | 3 | 4 } {
  const byName = new Map(cases.map(c => [c.name, c]))
  const closeDescSha = sha256(guidedCloseDescription(CLAUDE_CODE, ''))
  const agyGuidSha = sha256(agyGuidance())
  const seenGlobal = new Set<string>()
  const entries: RegradeEntry[] = []
  const caveats = emptyCaveats()

  for (const receipt of receipts) {
    if ((receipt.suite !== 'agent' && receipt.suite !== 'agent-no-guidance') || !Array.isArray(receipt.results))
      throw new Error(`expected an agent receipt with results (got suite=${String(receipt.suite)})`)
    if (receipt.stopped !== null && receipt.stopped !== undefined)
      return { stopped: receipt.stopped, entries: [], caveats, exitCode: 3 }

    const isGuided = receipt.suite === 'agent'
    const expected = expectedAgentRuns(receipt.args, cases)
    const matched = matchExpectedRuns(expected, receipt.results, seenGlobal)

    for (const { expected: exp, saved: r } of matched) {
      const base = { agent: exp.agent, name: exp.name, run: exp.run }
      const notRegradable = (reason: string) => entries.push({ ...base, status: 'not-regradable', reason })
      if (!r) {
        notRegradable('missing recorded run')
        continue
      }
      if (!isAgent(r.agent)) {
        notRegradable(`unknown agent "${r.agent}"`)
        continue
      }
      const c = byName.get(r.name)
      if (!c) {
        notRegradable(`case "${r.name}" not found in evals/agent-cases/`)
        continue
      }
      if (mode === 'exact' && receipt.isDirty !== false) {
        notRegradable('exact mode requires a clean receipt (isDirty === false)')
        continue
      }
      const host = AGENT_HOSTS[r.agent]
      const expectedTexts: [string, string][] = [
        [`tools ${host.agent}`, sha256(JSON.stringify(agentTools(host)))],
        ...(isGuided ? [[`guidanceText ${host.agent}`, sha256(guidanceText(host))] as [string, string]] : []),
        ...(r.agent === 'claude' && isGuided ? [['close description Claude', closeDescSha] as [string, string]] : []),
        ...(r.agent === 'agy' && isGuided ? [['guidance agy', agyGuidSha] as [string, string]] : []),
      ]
      const textMismatch = expectedTexts.find(([k, want]) => {
        const saved = receipt.texts?.[k]
        return mode === 'exact' ? saved !== want : saved !== undefined && saved !== want
      })
      if (textMismatch) {
        notRegradable(`model-read text "${textMismatch[0]}" changed or missing`)
        continue
      }
      const key = `${r.agent} ${r.name}`
      const savedInputSha = receipt.caseInputs?.[key]
      if (savedInputSha !== undefined) {
        if (savedInputSha !== caseInputSha(c)) {
          notRegradable(`caseInputs hash for "${r.name}" changed since receipt`)
          continue
        }
      } else if (mode === 'exact') {
        notRegradable('legacy receipt lacks caseInputs (run with --mode migrate to check probe replay)')
        continue
      }
      if (r.error !== null) {
        notRegradable(`saved run had error: ${r.error}`)
        continue
      }
      const missingFields = [
        !Array.isArray(r.calls) ? 'calls' : null,
        typeof r.reply !== 'string' ? 'reply' : null,
        typeof r.raw !== 'string' ? 'raw' : null,
        !Array.isArray(r.failed) ? 'failed' : null,
      ].filter(Boolean)
      if (missingFields.length > 0) {
        notRegradable(`saved run is missing required field(s): ${missingFields.join(', ')}`)
        continue
      }
      const streamErr = checkStreamConsistency(r.agent, r.calls!, r.raw!)
      if (streamErr !== null) {
        notRegradable(streamErr)
        continue
      }
      const probeErr = replayProbeCalls(r.agent, c, isGuided, r.calls!)
      if (probeErr !== null) {
        notRegradable(probeErr)
        continue
      }
      const evidenceErr = missingEvidence(r.agent, c, r)
      if (evidenceErr !== null) {
        notRegradable(evidenceErr)
        continue
      }
      const outcome: Outcome = {
        reply: r.reply!,
        calls: r.calls!,
        error: null,
        model: r.model ?? null,
        raw: r.raw!,
        ...(r.workDir !== undefined ? { workDir: r.workDir } : {}),
        ...(r.realWorkDir !== undefined ? { realWorkDir: r.realWorkDir } : {}),
        ...(r.previewFiles !== undefined ? { previewFiles: r.previewFiles } : {}),
      }
      const afterFailed = failures(outcome, c.checks, r.agent)
      if (mode === 'migrate') {
        if (receipt.isDirty !== false) caveats.dirtyRuns++
        if (expectedTexts.some(([k]) => receipt.texts?.[k] === undefined)) caveats.unverifiedPrompts++
        if (savedInputSha === undefined) caveats.unverifiedInputs++
      }
      entries.push({
        ...base,
        status: classifyFlip(r.failed!, afterFailed),
        beforeFailed: r.failed!,
        afterFailed,
      })
    }
  }

  const report = formatFlipReport('agent', mode, entries, caveats)
  const failed = entries.some(e => e.status !== 'not-regradable' && (e.afterFailed?.length ?? 0) > 0)
  const exitCode = regradeExitCode({
    stopped: null,
    mode,
    graded: report.graded,
    notRegradable: report.summary['not-regradable'],
    incomplete: report.incomplete,
    flips: report.flips,
    failed,
  })

  return { stopped: null, entries, caveats, exitCode }
}

/** Offline regrader CLI runner for `agent` receipts. */
export function regradeAgent(paths: string[], mode: RegradeMode, root: string): number {
  if (paths.length === 0) throw new Error('supply at least one agent receipt')
  const cases = readCases<CaseFile>(join(root, 'evals', 'agent-cases')).cases.map(withPrompt)
  const receipts = paths.map(p => JSON.parse(readFileSync(p, 'utf8')) as AgentReceipt)
  const r = regradeAgentReceipts(receipts, cases, mode)
  if (r.stopped !== null) {
    console.error(`stopped: ${r.stopped}`)
    return 3
  }
  const { lines } = formatFlipReport('agent', mode, r.entries, r.caveats)
  for (const line of lines) console.log(line)

  return r.exitCode
}
