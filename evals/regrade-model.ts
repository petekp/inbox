import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { transcriptCatchUpPrompt } from '../core/domain/catch-up-text'
import { conversationRead } from '../core/domain/conversation'
import { screenText } from '../core/domain/inbox-text'
import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { buildPrompt, systemText } from '../core/domain/ledger-prompt'
import { applyCatchUp, applyExchangeUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import type { Exchange, Ledger } from '../types'
import { sha256 } from './eval-receipts'
import { readCases } from './harness'
import { HOSTS, isOverLimitAnswer, limitMs } from './model-agents'
import type { Agent } from './model-agents'
import { failures, maskedAsks } from './model-checks'
import type { Check } from './model-checks'
import { classifyFlip, formatFlipReport } from './regrade-report'
import type { RegradeEntry, RegradeMode } from './regrade-report'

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
  texts?: Record<string, string>
  caseInputs?: Record<string, string>
  results: SavedModelRun[]
}

const isModelAgent = (a: string): a is Agent => a === 'claude' || a === 'codex' || a === 'agy'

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
 * Regrades a single in-memory Model receipt against `cases` under `mode`. Never checks `texts.runner` or
 * `texts.grading`. Returns `stopped` when the receipt itself halted for isolation, else per-run flip entries.
 */
export function regradeModelReceipt(
  receipt: ModelReceipt,
  cases: ModelCase[],
  mode: RegradeMode,
): { stopped: string | null; entries: RegradeEntry[] } {
  if (receipt.suite !== 'model' || !Array.isArray(receipt.results))
    throw new Error(`expected a model receipt with results (got suite=${String(receipt.suite)})`)
  if (receipt.stopped !== null && receipt.stopped !== undefined) return { stopped: receipt.stopped, entries: [] }

  const byName = new Map(cases.map(c => [c.name, c]))
  const allPromptsSha = sha256(JSON.stringify(cases.flatMap(c => ALL_AGENTS.map(a => caseInputsOf(a, c).prompt))))
  const systemSha: Record<Agent, string> = {
    claude: sha256(systemText(HOSTS.claude)),
    codex: sha256(systemText(HOSTS.codex)),
    agy: sha256(systemText(HOSTS.agy)),
  }

  const entries: RegradeEntry[] = []
  for (const r of receipt.results) {
    const base = { agent: r.agent, name: r.name, run: r.run }
    const notRegradable = (reason: string) => entries.push({ ...base, status: 'not-regradable', reason })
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
    } else if (mode === 'exact') {
      if (receipt.texts?.prompts !== allPromptsSha) {
        notRegradable('legacy receipt lacks caseInputs and model-input prompts hash differs')
        continue
      }
    }
    if (r.error !== null) {
      notRegradable(`saved run had error: ${r.error}`)
      continue
    }
    const ms = r.ledgerMs ?? r.durationMs ?? 0
    const reads = c.catchUp === undefined ? 'reply' : 'catch-up'
    const limit = limitMs(r.agent, reads)
    const answer = r.answer ?? null
    const beforeFailed = r.failed ?? []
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
    entries.push({
      ...base,
      status: classifyFlip(beforeFailed.length === 0, afterFailed.length === 0),
      beforeFailed,
      afterFailed,
    })
  }

  return { stopped: null, entries }
}

/** Offline regrader CLI runner for `model` receipts. Exit codes: 3 stopped > 1 fail > 2 not-regradable > 0 pass. */
export function regradeModel(paths: string[], mode: RegradeMode, root: string): number {
  if (paths.length === 0) throw new Error('supply at least one model receipt')
  const cases = readCases<ModelCase>(join(root, 'evals', 'cases')).cases
  const entries: RegradeEntry[] = []
  for (const path of paths) {
    const receipt: ModelReceipt = JSON.parse(readFileSync(path, 'utf8'))
    const r = regradeModelReceipt(receipt, cases, mode)
    if (r.stopped !== null) {
      console.error(`stopped (${path}): ${r.stopped}`)
      return 3
    }
    entries.push(...r.entries)
  }
  const { lines, summary } = formatFlipReport('model', mode, entries)
  for (const line of lines) console.log(line)
  const hasFailures = summary['pass->fail'] > 0 || summary['unchanged-fail'] > 0
  if (hasFailures) return 1
  if (summary['not-regradable'] > 0) return 2

  return 0
}
