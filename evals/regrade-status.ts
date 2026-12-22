import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

import { systemText } from '../core/domain/ledger-prompt'
import { statusSystem } from '../core/domain/status-prompt'
import type { GoalPartId } from '../core/domain/status-prompt-goal'
import { sha256 } from './eval-receipts'
import { HOSTS } from './model-agents'
import type { Agent } from './model-agents'
import { classifyFlip, formatFlipReport } from './regrade-report'
import type { RegradeEntry, RegradeMode } from './regrade-report'
import { blockingFailures, gradeReplay } from './status-grade'
import { replayRecorded } from './status-recorded'
import type { Replay } from './status-replay'
import {
  checkpointIssue,
  holdFailures,
  isBlocking,
  knownFailing,
  layerLines,
  layerTests,
  passingUntils,
  stepName,
} from './status-report'
import type { GradedCase, ReplayRun } from './status-report'
import { statusSelection } from './status-selection'

export type StatusReceipt = {
  suite: string
  isDirty?: boolean
  stopped: string | null
  args: string[]
  results: ReplayRun[]
  texts: Record<string, string>
  clis: Record<string, string | null>
}

const STATUS_TEXT_KEYS: Record<Agent, string> = {
  claude: 'status systemText',
  codex: 'status systemText codex',
  agy: 'status systemText agy',
}

/** Extracts model-input system-text hashes (explicitly excluding `runner` and grading hashes). */
function inputTextsOf(texts: Record<string, string> | undefined): Record<string, string> {
  if (!texts) return {}
  return Object.fromEntries(Object.entries(texts).filter(([k]) => k !== 'runner' && k !== 'grading'))
}

function blockingOf(replay: Replay, run: ReplayRun): string[] {
  return run.steps.flatMap((s, i) =>
    blockingFailures(s.rules ?? []).map(x => `${stepName(replay, i)} ${x.rule}: ${x.failures.join('; ')}`),
  )
}

async function regradeRun(
  replay: Replay,
  agent: Agent,
  run: ReplayRun,
  judged: boolean,
  mode: RegradeMode,
): Promise<{ run: ReplayRun; beforeFailed: string[]; afterFailed: string[] } | { reason: string }> {
  if (run.error !== null) return { reason: run.error ?? 'missing run outcome' }
  const issue = checkpointIssue(replay, run.steps, judged)
  if (issue?.kind === 'invalid') return { reason: issue.message }
  let steps
  try {
    steps = await replayRecorded(replay, agent, run.steps, sha256)
  } catch (e) {
    return { reason: e instanceof Error ? e.message : String(e) }
  }
  const rules = gradeReplay(replay, steps)
  const records = []
  for (const [i, step] of steps.entries()) {
    const saved = run.steps[i]
    if (
      !saved ||
      saved.label !== step.label ||
      saved.isStatusFailed !== step.isStatusFailed ||
      saved.page !== step.text
    )
      return { reason: `cannot reproduce saved step "${step.label}"` }
    for (const [n, call] of saved.calls.entries()) {
      if ('appliedStatus' in call && !isDeepStrictEqual(call.appliedStatus, step.calls[n]?.appliedStatus))
        return { reason: `different applied Status answer at "${step.label}"` }
    }
    const graded = rules[i]
    if (!graded) return { reason: `no fixed-rule grades for "${step.label}"` }
    records.push({ ...saved, calls: step.calls, rules: graded })
  }
  if (mode === 'exact' && issue?.kind === 'unreadable') {
    // Unreadable judge answers keep rule failures graded in both modes; only fixed rules and holds are rescored.
  }
  const regraded = { ...run, steps: records }
  return { run: regraded, beforeFailed: blockingOf(replay, run), afterFailed: blockingOf(replay, regraded) }
}

/**
 * Regrades one or more in-memory Status receipts under `mode`. Never checks `texts.runner`.
 * `exact` requires clean receipts and checks per-attempt `promptSha` (new receipts) or system-text hashes (legacy);
 * `migrate` allows rule-only changes while refusing counterfactual prompt, lifecycle, or rendered-page mismatches.
 */
export async function regradeStatusReceipts(
  receipts: { path: string; receipt: StatusReceipt }[],
  mode: RegradeMode,
): Promise<{
  stopped: string | null
  entries: RegradeEntry[]
  groups: GradedCase[]
  agents: Agent[]
  regradedCount: number
}> {
  const seen = new Set<string>()
  const cases = new Map<Replay, GradedCase>()
  const agents = new Set<Agent>()
  const entries: RegradeEntry[] = []
  let sharedInputs: Record<string, string> | undefined
  const cliVersions = new Map<Agent, string>()
  let regradedCount = 0

  for (const { path, receipt } of receipts) {
    if (receipt.suite !== 'status' || !Array.isArray(receipt.args) || !Array.isArray(receipt.results))
      throw new Error(`${path}: expected a Status replay receipt with its run arguments and results`)
    if (receipt.stopped !== null && typeof receipt.stopped !== 'string') throw new Error(`${path}: missing stop status`)
    if (receipt.stopped !== null)
      return { stopped: receipt.stopped, entries: [], groups: [], agents: [], regradedCount: 0 }

    const plan = statusSelection(receipt.args)
    const without = (plan.values.without?.split(',') ?? []) as GoalPartId[]
    const expectedStatusSha: Record<Agent, string> = {
      claude: sha256(statusSystem(without, HOSTS.claude)),
      codex: sha256(statusSystem(without, HOSTS.codex)),
      agy: sha256(statusSystem(without, HOSTS.agy)),
    }
    const expectedLedgerSha: Record<Agent, string> = {
      claude: sha256(systemText(HOSTS.claude)),
      codex: sha256(systemText(HOSTS.codex)),
      agy: sha256(systemText(HOSTS.agy)),
    }

    if (receipts.length > 1) {
      const inputs = inputTextsOf(receipt.texts)
      if (!receipt.texts?.models || (sharedInputs && !isDeepStrictEqual(sharedInputs, inputs)))
        throw new Error('cannot combine receipts with missing or different model or prompt hashes')
      sharedInputs = inputs
      const used = new Set(plan.agents)
      if (plan.values.judge) used.add('claude')
      for (const cli of used) {
        const version = receipt.clis?.[cli]
        if (!version || (cliVersions.has(cli) && cliVersions.get(cli) !== version))
          throw new Error(`cannot combine receipts with missing or different ${cli} CLI versions`)
        cliVersions.set(cli, version)
      }
    }

    const byId = new Map<string, ReplayRun>()
    for (const run of receipt.results) {
      const id = JSON.stringify([run.agent, run.name, run.run])
      if (seen.has(id)) throw new Error(`duplicate recorded run ${id}`)
      seen.add(id)
      byId.set(id, run)
    }

    for (const agent of plan.agents) {
      agents.add(agent)
      for (const replay of plan.replays) {
        const group = cases.get(replay) ?? { replay, runs: [] }
        cases.set(replay, group)
        for (let i = 0; i < plan.runsOf(replay); i++) {
          const id = JSON.stringify([agent, replay.name, i])
          const run = byId.get(id)
          byId.delete(id)
          if (!run) {
            entries.push({ agent, name: replay.name, run: i, status: 'not-regradable', reason: 'missing recorded run' })
            continue
          }
          if (mode === 'exact' && receipt.isDirty === true) {
            entries.push({
              agent,
              name: replay.name,
              run: i,
              status: 'not-regradable',
              reason: 'exact mode requires a clean receipt (isDirty === false)',
            })
            continue
          }
          const savedStatusSys = receipt.texts?.[STATUS_TEXT_KEYS[agent]]
          const savedLedgerSys = receipt.texts?.[`systemText ${agent}`]
          const hasPromptShas = run.steps.some(s => s.calls.some(c => typeof c.promptSha === 'string'))
          const sysMismatch =
            (savedStatusSys !== undefined && savedStatusSys !== expectedStatusSha[agent]) ||
            (replay.hasLedgerCalls && savedLedgerSys !== undefined && savedLedgerSys !== expectedLedgerSha[agent]) ||
            (mode === 'exact' && !hasPromptShas && savedStatusSys !== expectedStatusSha[agent])
          if (sysMismatch) {
            entries.push({
              agent,
              name: replay.name,
              run: i,
              status: 'not-regradable',
              reason: `Status/Ledger system text for ${agent} changed since receipt`,
            })
            continue
          }
          const res = await regradeRun(replay, agent, run, plan.values.judge, mode)
          if ('reason' in res) {
            entries.push({ agent, name: replay.name, run: i, status: 'not-regradable', reason: res.reason })
            continue
          }
          regradedCount++
          group.runs.push(res.run)
          entries.push({
            agent,
            name: replay.name,
            run: i,
            status: classifyFlip(res.beforeFailed.length === 0, res.afterFailed.length === 0),
            beforeFailed: res.beforeFailed,
            afterFailed: res.afterFailed,
          })
        }
      }
    }
    if (byId.size) throw new Error(`unexpected recorded run ${byId.keys().next().value}`)
  }

  return { stopped: null, entries, groups: [...cases.values()], agents: [...agents], regradedCount }
}

/** Offline regrader CLI runner for `status` receipts. Exit codes: 3 stopped > 1 blocked > 2 not-regradable > 0 pass. */
export async function regradeStatus(paths: string[], mode: RegradeMode = 'exact'): Promise<number> {
  if (!paths.length) throw new Error('supply at least one Status receipt')
  const loaded = paths.map(path => ({ path, receipt: JSON.parse(readFileSync(path, 'utf8')) as StatusReceipt }))
  const { stopped, entries, groups, agents, regradedCount } = await regradeStatusReceipts(loaded, mode)
  if (stopped !== null) {
    console.error(`stopped: ${stopped}`)
    return 3
  }
  const { lines, summary } = formatFlipReport('status', mode, entries)
  for (const line of lines) console.log(line)
  const tests = layerTests(groups, agents, false)
  for (const line of layerLines(tests)) console.log(line)
  const holds = holdFailures(groups)
  console.log(`code holds: ${holds.length === 0 ? 'none failed' : `${holds.length} failed`}`)
  for (const h of holds) console.log(`  x ${h}`)
  const known = knownFailing(groups)
  if (known.length > 0) console.log(`known failing: ${known.join('; ')}`)
  const passing = passingUntils(groups)
  if (passing.length > 0) console.log(`passed in every run, so its until may be stale: ${passing.join('; ')}`)
  const pages = groups.reduce((n, c) => n + c.runs.reduce((s, r) => s + r.steps.length, 0), 0)
  console.log(`Regraded ${regradedCount} runs, ${pages} pages (fixed rules and code holds).`)
  const blocked = tests.some(isBlocking) || holds.length > 0
  if (blocked) {
    console.log('blocked')
    return 1
  }
  if (summary['not-regradable'] > 0) {
    console.log('not graded')
    return 2
  }
  console.log('passes')
  return 0
}
