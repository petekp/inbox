import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

import { systemText } from '../core/domain/ledger-prompt'
import { statusSystem } from '../core/domain/status-prompt'
import type { GoalPartId } from '../core/domain/status-prompt-goal'
import { sha256 } from './eval-receipts'
import { HOSTS } from './model-agents'
import type { Agent } from './model-agents'
import {
  checkTextHashes,
  classifyFlip,
  emptyCaveats,
  finishRegrade,
  matchExpectedRuns,
  receiptScope,
  stoppedResult,
} from './regrade-report'
import type { RegradeEntry, RegradeMode, RegradeResult } from './regrade-report'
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
  noteLines,
  passingUntils,
  stepName,
} from './status-report'
import type { GradedCase, ReplayRun, StepRecord } from './status-report'
import type { RuleResult } from './status-rules'
import { statusSelection } from './status-selection'

type SavedStatusRun = ReplayRun & { incompleteReason?: string | null }

export type StatusReceipt = {
  runId?: string
  suite: string
  isDirty?: boolean
  stopped: string | null
  args: string[]
  results: SavedStatusRun[]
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

/**
 * Compares saved vs regraded per-step, per-rule `failures`, `fresh`, `isOpportunity`, `isHold`, and `until`.
 * Note: receipts do not save per-step replay `targets`, so edits to replay `targets` are outside offline diff detection.
 */
function diffStepRules(replay: Replay, savedSteps: StepRecord[], newSteps: StepRecord[]): string[] {
  const diffs: string[] = []
  for (const [i, newStep] of newSteps.entries()) {
    const savedStep = savedSteps[i]
    const where = stepName(replay, i)
    const oldByRule = new Map<string, RuleResult>((savedStep?.rules ?? []).map(r => [r.rule, r]))
    const newByRule = new Map<string, RuleResult>(newStep.rules.map(r => [r.rule, r]))
    const ids = new Set([...oldByRule.keys(), ...newByRule.keys()])
    for (const id of ids) {
      const o = oldByRule.get(id)
      const n = newByRule.get(id)
      if (!o || !n) {
        diffs.push(`${where} ${id}: rule ${o ? 'removed' : 'added'}`)
        continue
      }
      if (o.isOpportunity !== n.isOpportunity)
        diffs.push(`${where} ${id}: isOpportunity ${String(o.isOpportunity)} -> ${String(n.isOpportunity)}`)
      if (Boolean(o.isHold) !== Boolean(n.isHold))
        diffs.push(`${where} ${id}: isHold ${String(Boolean(o.isHold))} -> ${String(Boolean(n.isHold))}`)
      if ((o.until ?? null) !== (n.until ?? null))
        diffs.push(`${where} ${id}: until ${String(o.until ?? null)} -> ${String(n.until ?? null)}`)
      if (!isDeepStrictEqual(o.failures, n.failures))
        diffs.push(`${where} ${id}: failures ${o.failures.length} -> ${n.failures.length}`)
      if (!isDeepStrictEqual(o.fresh, n.fresh))
        diffs.push(`${where} ${id}: fresh ${o.fresh.length} -> ${n.fresh.length}`)
    }
  }
  return diffs
}

async function regradeRun(
  replay: Replay,
  agent: Agent,
  run: SavedStatusRun,
  judged: boolean,
  requirePromptSha: boolean,
  grade: typeof gradeReplay,
): Promise<
  | { run: ReplayRun; beforeFailed: string[]; afterFailed: string[]; diffs: string[]; incomplete: boolean }
  | { reason: string }
> {
  if (run.error !== null) return { reason: run.error ?? 'missing run outcome' }
  if (!Array.isArray(run.steps)) return { reason: 'missing saved steps' }
  const issue = checkpointIssue(replay, run.steps, judged)
  if (issue?.kind === 'invalid') return { reason: issue.message }
  let steps
  try {
    steps = await replayRecorded(replay, agent, run.steps, sha256, requirePromptSha)
  } catch (e) {
    return { reason: e instanceof Error ? e.message : String(e) }
  }
  const rules = grade(replay, steps)
  const records: StepRecord[] = []
  for (const [i, step] of steps.entries()) {
    const saved = run.steps[i]
    if (
      !saved ||
      saved.label !== step.label ||
      saved.isStatusFailed !== step.isStatusFailed ||
      saved.page !== step.text
    )
      return { reason: `cannot reproduce saved step "${step.label}"` }
    if (!Array.isArray(saved.rules)) return { reason: `missing saved rules at "${step.label}"` }
    for (const [n, call] of saved.calls.entries()) {
      if ('appliedStatus' in call && !isDeepStrictEqual(call.appliedStatus, step.calls[n]?.appliedStatus))
        return { reason: `different applied Status answer at "${step.label}"` }
    }
    const graded = rules[i]
    if (!graded) return { reason: `no fixed-rule grades for "${step.label}"` }
    records.push({ ...saved, calls: step.calls, rules: graded })
  }
  const regraded = { ...run, steps: records }
  const incomplete =
    Boolean(run.incompleteReason) ||
    run.steps.some(s => s.isOperationalFailure) ||
    steps.some(s => s.isOperationalFailure) ||
    issue?.kind === 'unreadable'
  return {
    run: regraded,
    beforeFailed: blockingOf(replay, run),
    afterFailed: blockingOf(replay, regraded),
    diffs: diffStepRules(replay, run.steps, records),
    incomplete,
  }
}

/**
 * Regrades one or more in-memory Status receipts under `mode`. Never checks `texts.runner`.
 * `exact` requires clean receipts (`isDirty === false`), matching system-text hashes, complete `promptSha` whenever
 * any call recorded it, and per-step/rule parity (exiting 4 on any flip). Incomplete runs keep their rule failures in
 * `groups` while counting toward incomplete exit 2.
 */
export async function regradeStatusReceipts(
  receipts: { path: string; receipt: StatusReceipt }[],
  mode: RegradeMode,
  opts: { grade?: typeof gradeReplay } = {},
): Promise<RegradeResult & { groups: GradedCase[]; agents: Agent[]; regradedCount: number }> {
  const grade = opts.grade ?? gradeReplay
  const seenGlobal = new Set<string>()
  const cases = new Map<Replay, GradedCase>()
  const agents = new Set<Agent>()
  const entries: RegradeEntry[] = []
  const caveats = emptyCaveats()
  let sharedInputs: Record<string, string> | undefined
  const cliVersions = new Map<Agent, string>()
  let regradedCount = 0

  for (const { path, receipt } of receipts) {
    if (receipt.suite !== 'status' || !Array.isArray(receipt.args) || !Array.isArray(receipt.results))
      throw new Error(`${path}: expected a Status replay receipt with its run arguments and results`)
    if (receipt.stopped !== null && typeof receipt.stopped !== 'string') throw new Error(`${path}: missing stop status`)
    if (receipt.stopped !== null) return { ...stoppedResult(receipt.stopped), groups: [], agents: [], regradedCount: 0 }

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

    const expected = plan.agents.flatMap(agent =>
      plan.replays.flatMap(replay =>
        Array.from({ length: plan.runsOf(replay) }, (_, run) => ({ agent, name: replay.name, run })),
      ),
    )
    const matched = matchExpectedRuns(expected, receipt.results, seenGlobal, receiptScope(receipt, sha256))
    const replayByName = new Map(plan.replays.map(r => [r.name, r]))
    const receiptHasAnyPromptSha = receipt.results.some(
      r =>
        Array.isArray(r.steps) &&
        r.steps.some(s => Array.isArray(s.calls) && s.calls.some(c => typeof c.promptSha === 'string')),
    )

    for (const { expected: exp, saved: run, unexpected } of matched) {
      const notRegradable = (reason: string) =>
        entries.push({ agent: exp.agent, name: exp.name, run: exp.run, status: 'not-regradable', reason })
      if (unexpected) {
        notRegradable('unexpected recorded run')
        continue
      }
      const agent = exp.agent as Agent
      agents.add(agent)
      const replay = replayByName.get(exp.name)
      if (!replay) {
        notRegradable(`unknown replay "${exp.name}"`)
        continue
      }
      const group = cases.get(replay) ?? { replay, runs: [] }
      cases.set(replay, group)
      if (!run) {
        notRegradable('missing recorded run')
        continue
      }
      if (mode === 'exact' && receipt.isDirty !== false) {
        notRegradable('exact mode requires a clean receipt (isDirty === false)')
        continue
      }
      const expectedTexts: [string, string][] = [
        [STATUS_TEXT_KEYS[agent], expectedStatusSha[agent]],
        ...(replay.hasLedgerCalls ? [[`systemText ${agent}`, expectedLedgerSha[agent]] as [string, string]] : []),
      ]
      const textCheck = checkTextHashes(receipt.texts, expectedTexts, mode)
      if (textCheck.mismatch) {
        notRegradable(`Status/Ledger system text for ${agent} changed or missing`)
        continue
      }
      const runHasPromptSha = run.steps.some(s => s.calls.some(c => typeof c.promptSha === 'string'))
      const requirePromptSha = receiptHasAnyPromptSha || runHasPromptSha
      const res = await regradeRun(replay, agent, run, plan.values.judge, requirePromptSha, grade)
      if ('reason' in res) {
        notRegradable(res.reason)
        continue
      }
      if (mode === 'migrate') {
        if (receipt.isDirty !== false) caveats.dirtyRuns++
        if (textCheck.hasMissing) caveats.unverifiedPrompts++
        if (!runHasPromptSha) caveats.unverifiedInputs++
      }
      regradedCount++
      group.runs.push(res.run)
      entries.push({
        agent,
        name: replay.name,
        run: exp.run,
        status: classifyFlip(res.beforeFailed, res.afterFailed, res.diffs),
        beforeFailed: res.beforeFailed,
        afterFailed: res.afterFailed,
        diffs: res.diffs,
        ...(res.incomplete ? { incomplete: true } : {}),
      })
    }
  }

  const groups = [...cases.values()]
  const agentList = [...agents]
  const blocked = layerTests(groups, agentList, false).some(isBlocking) || holdFailures(groups).length > 0
  return { ...finishRegrade('status', mode, entries, caveats, blocked), groups, agents: agentList, regradedCount }
}

/** Offline regrader CLI runner for `status` receipts. */
export async function regradeStatus(paths: string[], mode: RegradeMode = 'exact'): Promise<number> {
  if (!paths.length) throw new Error('supply at least one Status receipt')
  const loaded = paths.map(path => ({ path, receipt: JSON.parse(readFileSync(path, 'utf8')) as StatusReceipt }))
  const res = await regradeStatusReceipts(loaded, mode)
  if (res.stopped !== null) {
    console.error(`stopped: ${res.stopped}`)
    return 3
  }
  const { report, groups, agents, regradedCount, exitCode } = res
  for (const line of report.lines) console.log(line)
  const tests = layerTests(groups, agents, false)
  for (const line of layerLines(tests)) console.log(line)
  const holds = holdFailures(groups)
  console.log(`code holds: ${holds.length === 0 ? 'none failed' : `${holds.length} failed`}`)
  for (const h of holds) console.log(`  x ${h}`)
  for (const note of noteLines(groups, agents)) console.log(`note: ${note}`)
  const known = knownFailing(groups)
  if (known.length > 0) console.log(`known failing: ${known.join('; ')}`)
  const passing = passingUntils(groups)
  if (passing.length > 0) console.log(`passed in every run, so its until may be stale: ${passing.join('; ')}`)
  const pages = groups.reduce((n, c) => n + c.runs.reduce((s, r) => s + r.steps.length, 0), 0)
  console.log(`Regraded ${regradedCount} runs, ${pages} pages (fixed rules and code holds).`)
  console.log(
    exitCode === 4
      ? 'flips detected'
      : exitCode === 1
        ? 'blocked'
        : exitCode === 2
          ? 'not graded'
          : report.flips > 0
            ? 'passes with flips'
            : 'passes',
  )
  return exitCode
}
