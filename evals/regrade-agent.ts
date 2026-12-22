import { readFileSync } from 'node:fs'
import { join } from 'node:path'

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
import { caseInputSha, withPrompt } from './agent-press'
import type { CaseFile } from './agent-press'
import { agyGuidance, agySteps } from './agy-plugin'
import { caseEarlier } from './case-history'
import { callsStreamMismatch } from './eval-calls-check'
import { parseStrictJsonl } from './eval-isolation'
import { sha256 } from './eval-receipts'
import { readCases } from './harness'
import { probeTools, servedTools } from './probe-tools'
import {
  checkTextHashes,
  classifyFlip,
  emptyCaveats,
  expectedCaseRuns,
  finishRegrade,
  matchExpectedRuns,
  receiptScope,
  stoppedResult,
} from './regrade-report'
import type { RegradeEntry, RegradeMode, RegradeResult } from './regrade-report'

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
  runId?: string
  suite: string
  isDirty?: boolean
  stopped?: string | null
  args?: string[]
  texts?: Record<string, string>
  caseInputs?: Record<string, string>
  results: SavedAgentRun[]
}

type CompleteAgentRun = SavedAgentRun & {
  calls: Call[]
  reply: string
  raw: string
  failed: string[]
}

const missingAgentFields = (r: SavedAgentRun): string[] =>
  [
    !Array.isArray(r.calls) ? 'calls' : null,
    typeof r.reply !== 'string' ? 'reply' : null,
    typeof r.raw !== 'string' ? 'raw' : null,
    !Array.isArray(r.failed) ? 'failed' : null,
  ].filter((x): x is string => x !== null)

const hasRequiredAgentFields = (r: SavedAgentRun): r is CompleteAgentRun => missingAgentFields(r).length === 0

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

function selectAgentHosts(opt: string): Agent[] {
  const agents = AGENT_SELECTIONS[opt]
  if (!agents) throw new Error(`Unknown --agent ${opt} in receipt args`)
  return agents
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
  if (agent === 'agy') return callsStreamMismatch('agy', PROBE, calls, agySteps(raw))?.message ?? null
  const { events, invalid } = parseStrictJsonl(raw)
  if (invalid.length > 0) return `raw stdout contains ${invalid.length} non-JSONL line(s)`
  return callsStreamMismatch(agent, PROBE, calls, events)?.message ?? null
}

function missingEvidence(agent: Agent, c: Case, r: SavedAgentRun): string | null {
  const applicable = c.checks.filter(chk => !chk.agents || chk.agents.includes(agent))
  if (
    applicable.some(chk => 'newQuestion' in chk && chk.newQuestion.choices.some(ch => ch.preview)) &&
    (!r.workDir || !Array.isArray(r.previewFiles))
  )
    return 'unsupported-evidence: missing workDir/previewFiles for preview check'
  if (
    agent !== 'claude' &&
    applicable.some(chk => 'ran' in chk || 'notRan' in chk || 'noMerge' in chk) &&
    (typeof r.raw !== 'string' || r.raw.trim() === '')
  )
    return 'unsupported-evidence: missing raw shell transcript for shell/merge check'
  return null
}

/**
 * Regrades one or more in-memory Agent receipts against `cases` under `mode`. Enforces expected-run completeness,
 * required evidence fields (`calls`, `reply`, `raw`, `failed`), `callsStreamMismatch`, and probe replay.
 */
export function regradeAgentReceipts(receipts: AgentReceipt[], cases: Case[], mode: RegradeMode): RegradeResult {
  const byName = new Map(cases.map(c => [c.name, c]))
  const closeDescSha = sha256(guidedCloseDescription(CLAUDE_CODE, ''))
  const agyGuidSha = sha256(agyGuidance())
  const seenGlobal = new Set<string>()
  const entries: RegradeEntry[] = []
  const caveats = emptyCaveats()

  for (const receipt of receipts) {
    if ((receipt.suite !== 'agent' && receipt.suite !== 'agent-no-guidance') || !Array.isArray(receipt.results))
      throw new Error(`expected an agent receipt with results (got suite=${String(receipt.suite)})`)
    if (receipt.stopped !== null && receipt.stopped !== undefined) return stoppedResult(receipt.stopped)

    const isGuided = receipt.suite === 'agent'
    const expected = expectedCaseRuns({
      suite: 'agent',
      mode,
      args: receipt.args,
      defaultRuns: 5,
      selectAgents: selectAgentHosts,
      cases,
      caseInputs: receipt.caseInputs,
      results: receipt.results,
    })
    const matched = matchExpectedRuns(expected, receipt.results, seenGlobal, receiptScope(receipt, sha256))

    for (const { expected: exp, saved: r, unexpected } of matched) {
      const base = { agent: exp.agent, name: exp.name, run: exp.run }
      const skip = (reason: string) => entries.push({ ...base, status: 'not-regradable', reason })
      if (unexpected) {
        skip('unexpected recorded run')
        continue
      }
      if (!r) {
        skip('missing recorded run')
        continue
      }
      if (!isAgent(r.agent)) {
        skip(`unknown agent "${r.agent}"`)
        continue
      }
      const c = byName.get(r.name)
      if (!c) {
        skip(`case "${r.name}" not found in evals/agent-cases/`)
        continue
      }
      if (mode === 'exact' && receipt.isDirty !== false) {
        skip('exact mode requires a clean receipt (isDirty === false)')
        continue
      }
      const host = AGENT_HOSTS[r.agent]
      const expectedTexts: [string, string][] = [
        [`tools ${host.agent}`, sha256(JSON.stringify(agentTools(host)))],
        ...(isGuided ? [[`guidanceText ${host.agent}`, sha256(guidanceText(host))] as [string, string]] : []),
        ...(r.agent === 'claude' && isGuided ? [['close description Claude', closeDescSha] as [string, string]] : []),
        ...(r.agent === 'agy' && isGuided ? [['guidance agy', agyGuidSha] as [string, string]] : []),
      ]
      const textCheck = checkTextHashes(receipt.texts, expectedTexts, mode)
      if (textCheck.mismatch) {
        skip(`model-read text "${textCheck.mismatch}" changed or missing`)
        continue
      }
      const savedInputSha = receipt.caseInputs?.[`${r.agent} ${r.name}`]
      if (savedInputSha !== undefined ? savedInputSha !== caseInputSha(c) : mode === 'exact') {
        skip(
          savedInputSha !== undefined
            ? `caseInputs hash for "${r.name}" changed since receipt`
            : 'legacy receipt lacks caseInputs (run with --mode migrate to check probe replay)',
        )
        continue
      }
      if (r.error !== null) {
        skip(`saved run had error: ${r.error}`)
        continue
      }
      if (!hasRequiredAgentFields(r)) {
        skip(`saved run is missing required field(s): ${missingAgentFields(r).join(', ')}`)
        continue
      }
      const err =
        checkStreamConsistency(r.agent, r.calls, r.raw) ??
        replayProbeCalls(r.agent, c, isGuided, r.calls) ??
        missingEvidence(r.agent, c, r)
      if (err !== null) {
        skip(err)
        continue
      }
      const outcome: Outcome = {
        reply: r.reply,
        calls: r.calls,
        error: null,
        model: r.model ?? null,
        raw: r.raw,
        ...(r.workDir !== undefined ? { workDir: r.workDir } : {}),
        ...(r.realWorkDir !== undefined ? { realWorkDir: r.realWorkDir } : {}),
        ...(r.previewFiles !== undefined ? { previewFiles: r.previewFiles } : {}),
      }
      const afterFailed = failures(outcome, c.checks, r.agent)
      if (mode === 'migrate') {
        if (receipt.isDirty !== false) caveats.dirtyRuns++
        if (textCheck.hasMissing) caveats.unverifiedPrompts++
        if (savedInputSha === undefined) caveats.unverifiedInputs++
      }
      entries.push({ ...base, status: classifyFlip(r.failed, afterFailed), beforeFailed: r.failed, afterFailed })
    }
  }

  const failed = entries.some(e => e.status !== 'not-regradable' && (e.afterFailed?.length ?? 0) > 0)
  return finishRegrade('agent', mode, entries, caveats, failed)
}

/** Offline regrader CLI runner for `agent` receipts. */
export function regradeAgent(paths: string[], mode: RegradeMode, root: string): number {
  if (paths.length === 0) throw new Error('supply at least one agent receipt')
  const cases = readCases<CaseFile>(join(root, 'evals', 'agent-cases')).cases.map(withPrompt)
  const r = regradeAgentReceipts(
    paths.map(p => JSON.parse(readFileSync(p, 'utf8')) as AgentReceipt),
    cases,
    mode,
  )
  if (r.stopped !== null) {
    console.error(`stopped: ${r.stopped}`)
    return 3
  }
  for (const line of r.report.lines) console.log(line)
  return r.exitCode
}
