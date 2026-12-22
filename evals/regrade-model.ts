import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { transcriptCatchUpPrompt } from '../core/domain/catch-up-text'
import { conversationRead } from '../core/domain/conversation'
import { screenText } from '../core/domain/inbox-text'
import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { buildPrompt, systemText } from '../core/domain/ledger-prompt'
import { applyCatchUp, applyExchangeUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import type { Exchange, Ledger } from '../types'
import { sha256 } from './eval-receipts'
import { readCases, runCount, selectCases } from './harness'
import { HOSTS, isOverLimitAnswer, limitMs, selectAgents } from './model-agents'
import type { Agent } from './model-agents'
import { failures, maskedAsks } from './model-checks'
import type { Check } from './model-checks'
import { classifyFlip, emptyCaveats, formatFlipReport, matchExpectedRuns, regradeExitCode } from './regrade-report'
import type { ExpectedRun, RegradeCaveats, RegradeEntry, RegradeMode } from './regrade-report'

const NOW = 100
const ALL_AGENTS: Agent[] = ['claude', 'codex', 'agy']

export type ModelCase = {
  name: string
  about: string
  ledger: Partial<Ledger>
  exchange: Partial<Omit<Exchange, 'screen'>>
  screen?: { isOpen: boolean; tab?: string; isPage?: boolean }
  catchUp?: string
  checks: Check[]
  min?: Partial<Record<Agent, number>>
}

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
  suite: string
  isDirty?: boolean
  stopped?: string | null
  args?: string[]
  texts?: Record<string, string>
  caseInputs?: Record<string, string>
  results: SavedModelRun[]
}

const isModelAgent = (a: string): a is Agent => a === 'claude' || a === 'codex' || a === 'agy'

function expectedModelRuns(args: string[] | undefined, cases: ModelCase[]): ExpectedRun[] {
  if (!Array.isArray(args)) throw new Error('model receipt is missing args')
  const { values } = parseArgs({
    args,
    strict: false,
    options: {
      agent: { type: 'string', default: 'both' },
      runs: { type: 'string', default: '8' },
      case: { type: 'string', multiple: true },
    },
  })
  const agents = selectAgents(typeof values.agent === 'string' ? values.agent : 'both')
  const runs = runCount(typeof values.runs === 'string' ? values.runs : '8')
  const selected = selectCases(cases, Array.isArray(values.case) ? (values.case as string[]) : undefined)
  return agents.flatMap(agent =>
    selected.flatMap(c => Array.from({ length: runs }, (_, run) => ({ agent, name: c.name, run }))),
  )
}

function caseInputsOf(agent: Agent, c: ModelCase) {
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
  const prompt =
    c.catchUp === undefined ? buildPrompt(ledger, ex) : transcriptCatchUpPrompt(ledger, ex.screen, c.catchUp)
  const inputSha = sha256(
    JSON.stringify({ ledger: c.ledger, exchange: c.exchange, screen: c.screen, catchUp: c.catchUp }),
  )

  return { ledger, ex, prompt, inputSha }
}

/**
 * Regrades one or more in-memory Model receipts against `cases` under `mode`. Enforces expected-run completeness from
 * `receipt.args`, rejects duplicates/missing fields, and never checks `texts.runner` or `texts.grading`.
 */
export function regradeModelReceipts(
  receipts: ModelReceipt[],
  cases: ModelCase[],
  mode: RegradeMode,
): { stopped: string | null; entries: RegradeEntry[]; caveats: RegradeCaveats; exitCode: 0 | 1 | 2 | 3 | 4 } {
  const byName = new Map(cases.map(c => [c.name, c]))
  const allPromptsSha = sha256(JSON.stringify(cases.flatMap(c => ALL_AGENTS.map(a => caseInputsOf(a, c).prompt))))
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
    if (receipt.stopped !== null && receipt.stopped !== undefined)
      return { stopped: receipt.stopped, entries: [], caveats, exitCode: 3 }

    const expected = expectedModelRuns(receipt.args, cases)
    const matched = matchExpectedRuns(expected, receipt.results, seenGlobal)

    for (const { expected: exp, saved: r } of matched) {
      const base = { agent: exp.agent, name: exp.name, run: exp.run }
      const notRegradable = (reason: string) => entries.push({ ...base, status: 'not-regradable', reason })
      if (!r) {
        notRegradable('missing recorded run')
        continue
      }
      if (!isModelAgent(r.agent)) {
        notRegradable(`unknown model agent "${r.agent}"`)
        continue
      }
      const c = byName.get(r.name)
      if (!c) {
        notRegradable(`case "${r.name}" not found in evals/cases/`)
        continue
      }
      if (mode === 'exact' && receipt.isDirty !== false) {
        notRegradable('exact mode requires a clean receipt (isDirty === false)')
        continue
      }
      const sysKey = `systemText ${r.agent}`
      const savedSys = receipt.texts?.[sysKey]
      if (mode === 'exact' && savedSys !== systemSha[r.agent]) {
        notRegradable(`systemText for ${r.agent} changed or missing`)
        continue
      }
      if (mode === 'migrate' && savedSys !== undefined && savedSys !== systemSha[r.agent]) {
        notRegradable(`systemText for ${r.agent} changed since receipt`)
        continue
      }
      const { ledger, ex, inputSha } = caseInputsOf(r.agent, c)
      const key = `${r.agent} ${r.name}`
      const savedInputSha = receipt.caseInputs?.[key]
      if (savedInputSha !== undefined) {
        if (savedInputSha !== inputSha) {
          notRegradable(`caseInputs hash for "${r.name}" changed since receipt`)
          continue
        }
      } else if (mode === 'exact' && receipt.texts?.prompts !== allPromptsSha) {
        notRegradable('legacy receipt lacks caseInputs and model-input prompts hash differs')
        continue
      }
      if (r.error !== null) {
        notRegradable(`saved run had error: ${r.error}`)
        continue
      }
      if (!Array.isArray(r.failed)) {
        notRegradable('saved run is missing required failed list')
        continue
      }
      const ms = r.ledgerMs ?? r.durationMs ?? 0
      const reads = c.catchUp === undefined ? 'reply' : 'catch-up'
      const limit = limitMs(r.agent, reads)
      const answer = r.answer ?? null
      let afterFailed: string[]
      if (isOverLimitAnswer(answer, ms, limit, Boolean(r.isTimedOut))) {
        afterFailed = [`took ${Math.round(ms / 1000)} s, past the host's ${limit / 1000} s limit`]
      } else if (answer === null) {
        notRegradable('saved run has null answer without timeout')
        continue
      } else {
        const parsed = parseReply(answer, c.catchUp ?? ex)
        if (parsed === null) {
          afterFailed = ['no answer the mod can read']
        } else {
          const applied =
            c.catchUp === undefined
              ? applyExchangeUpdate(ledger, parsed, ex, NOW, NOW)
              : applyCatchUp(ledger, parsed, conversationRead(c.catchUp), NOW, NOW)
          const masked = maskedAsks(parsed, ledger, applied)
          afterFailed = failures(ledger, applied, c.checks, masked)
        }
      }
      if (mode === 'migrate') {
        if (receipt.isDirty !== false) caveats.dirtyRuns++
        if (savedSys === undefined) caveats.unverifiedPrompts++
        if (savedInputSha === undefined && receipt.texts?.prompts !== allPromptsSha) caveats.unverifiedInputs++
      }
      entries.push({
        ...base,
        status: classifyFlip(r.failed, afterFailed),
        beforeFailed: r.failed,
        afterFailed,
      })
    }
  }

  const report = formatFlipReport('model', mode, entries, caveats)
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

/** Offline regrader CLI runner for `model` receipts. */
export function regradeModel(paths: string[], mode: RegradeMode, root: string): number {
  if (paths.length === 0) throw new Error('supply at least one model receipt')
  const cases = readCases<ModelCase>(join(root, 'evals', 'cases')).cases
  const receipts = paths.map(p => JSON.parse(readFileSync(p, 'utf8')) as ModelReceipt)
  const r = regradeModelReceipts(receipts, cases, mode)
  if (r.stopped !== null) {
    console.error(`stopped: ${r.stopped}`)
    return 3
  }
  const { lines } = formatFlipReport('model', mode, r.entries, r.caveats)
  for (const line of lines) console.log(line)

  return r.exitCode
}
