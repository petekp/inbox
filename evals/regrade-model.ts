import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { conversationRead } from '../core/domain/conversation'
import { systemText } from '../core/domain/ledger-prompt'
import { applyCatchUp, applyExchangeUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { sha256 } from './eval-receipts'
import { readCases } from './harness'
import { HOSTS, isOverLimitAnswer, limitMs, selectAgents } from './model-agents'
import type { Agent } from './model-agents'
import { inputs, NOW, type Case as ModelCase } from './model-case'
import { failures, formatIssues, maskedAsks } from './model-checks'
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

export type { ModelCase }

const ALL_AGENTS: Agent[] = ['claude', 'codex', 'agy']

type SavedModelRun = {
  agent: string
  name: string
  run: number
  error: string | null
  failed?: string[]
  answer?: string | null
  ledgerMs?: number
  durationMs?: number
  isTimedOut?: boolean
}

export type ModelReceipt = {
  runId?: string
  suite: string
  isDirty?: boolean
  stopped?: string | null
  args?: string[]
  texts?: Record<string, string>
  caseInputs?: Record<string, string>
  results: SavedModelRun[]
}

const isModelAgent = (a: string): a is Agent => a === 'claude' || a === 'codex' || a === 'agy'

const modelInputSha = (c: ModelCase) =>
  sha256(
    JSON.stringify({
      ledger: c.ledger,
      recordQuestion: c.recordQuestion,
      exchange: c.exchange,
      screen: c.screen,
      catchUp: c.catchUp,
    }),
  )

/**
 * Regrades one or more in-memory Model receipts against `cases` under `mode`. Enforces expected-run completeness,
 * rejects duplicates/missing fields, and never checks `texts.runner` or `texts.grading`.
 */
export function regradeModelReceipts(receipts: ModelReceipt[], cases: ModelCase[], mode: RegradeMode): RegradeResult {
  const byName = new Map(cases.map(c => [c.name, c]))
  const allPromptsSha = sha256(JSON.stringify(cases.flatMap(c => ALL_AGENTS.map(a => inputs(a, c).prompt))))
  const systemSha: Record<Agent, string> = {
    claude: sha256(systemText(HOSTS.claude)),
    codex: sha256(systemText(HOSTS.codex)),
    agy: sha256(systemText(HOSTS.agy)),
  }
  const seenGlobal = new Set<string>()
  const entries: RegradeEntry[] = []
  const caveats = emptyCaveats()

  for (const receipt of receipts) {
    if (receipt.suite !== 'model' || !Array.isArray(receipt.results))
      throw new Error(`expected a model receipt with results (got suite=${String(receipt.suite)})`)
    if (receipt.stopped !== null && receipt.stopped !== undefined) return stoppedResult(receipt.stopped)

    const expected = expectedCaseRuns({
      suite: 'model',
      mode,
      args: receipt.args,
      defaultRuns: 8,
      selectAgents,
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
      if (!isModelAgent(r.agent)) {
        skip(`unknown model agent "${r.agent}"`)
        continue
      }
      const c = byName.get(r.name)
      if (!c) {
        skip(`case "${r.name}" not found in evals/cases/`)
        continue
      }
      if (mode === 'exact' && receipt.isDirty !== false) {
        skip('exact mode requires a clean receipt (isDirty === false)')
        continue
      }
      const textCheck = checkTextHashes(receipt.texts, [[`systemText ${r.agent}`, systemSha[r.agent]]], mode)
      if (textCheck.mismatch) {
        skip(`systemText for ${r.agent} changed or missing`)
        continue
      }
      const { ledger, ex } = inputs(r.agent, c)
      const inputSha = modelInputSha(c)
      const savedInputSha = receipt.caseInputs?.[`${r.agent} ${r.name}`]
      if (
        savedInputSha !== undefined
          ? savedInputSha !== inputSha
          : mode === 'exact' && receipt.texts?.prompts !== allPromptsSha
      ) {
        skip(
          savedInputSha !== undefined
            ? `caseInputs hash for "${r.name}" changed since receipt`
            : 'legacy receipt lacks caseInputs and model-input prompts hash differs',
        )
        continue
      }
      if (r.error !== null) {
        skip(`saved run had error: ${r.error}`)
        continue
      }
      if (!Array.isArray(r.failed)) {
        skip('saved run is missing required failed list')
        continue
      }
      const ms = r.ledgerMs ?? r.durationMs ?? 0
      const limit = limitMs(r.agent, c.catchUp === undefined ? 'reply' : 'catch-up')
      const answer = r.answer ?? null
      let afterFailed: string[]
      if (isOverLimitAnswer(answer, ms, limit, Boolean(r.isTimedOut))) {
        afterFailed = [`took ${Math.round(ms / 1000)} s, past the host's ${limit / 1000} s limit`]
      } else if (answer === null) {
        skip('saved run has null answer without timeout')
        continue
      } else {
        const parsed = parseReply(answer, c.catchUp ?? ex)
        if (parsed === null) afterFailed = ['no answer the mod can read']
        else {
          const applied =
            c.catchUp === undefined
              ? applyExchangeUpdate(ledger, parsed, ex, NOW, NOW)
              : applyCatchUp(ledger, parsed, conversationRead(c.catchUp), NOW, NOW)
          afterFailed = failures(
            ledger,
            applied,
            c.checks,
            maskedAsks(parsed, ledger, applied),
            formatIssues(answer, parsed, ledger),
          )
        }
      }
      if (mode === 'migrate') {
        if (receipt.isDirty !== false) caveats.dirtyRuns++
        if (textCheck.hasMissing) caveats.unverifiedPrompts++
        if (savedInputSha === undefined && receipt.texts?.prompts !== allPromptsSha) caveats.unverifiedInputs++
      }
      entries.push({ ...base, status: classifyFlip(r.failed, afterFailed), beforeFailed: r.failed, afterFailed })
    }
  }

  const failed = entries.some(e => e.status !== 'not-regradable' && (e.afterFailed?.length ?? 0) > 0)
  return finishRegrade('model', mode, entries, caveats, failed)
}

/** Offline regrader CLI runner for `model` receipts. */
export function regradeModel(paths: string[], mode: RegradeMode, root: string): number {
  if (paths.length === 0) throw new Error('supply at least one model receipt')
  const cases = readCases<ModelCase>(join(root, 'evals', 'cases')).cases
  const r = regradeModelReceipts(
    paths.map(p => JSON.parse(readFileSync(p, 'utf8')) as ModelReceipt),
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
