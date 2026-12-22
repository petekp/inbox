/**
 * Replays saved Status receipts with the current fixed rules. Requires the selected runs and their original pages.
 * Judge evidence from a judged receipt is checked for completeness. Only fixed rules and code holds are rescored.
 *
 * Usage: node status-regrade.mjs <results.json>...
 */
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

import { gradeReplay } from './status-grade'
import { replayRecorded } from './status-recorded'
import type { Replay } from './status-replay'
import type { Agent } from './model-agents'
import { statusSelection } from './status-selection'
import {
  checkpointProblem,
  holdFailures,
  isBlocking,
  knownFailing,
  layerLines,
  layerTests,
  passingUntils,
} from './status-report'
import type { GradedCase, ReplayRun } from './status-report'

type Receipt = {
  suite: string
  stopped: string | null
  args: string[]
  results: ReplayRun[]
  texts: Record<string, string>
  clis: Record<string, string | null>
}

async function regradeRun(replay: Replay, agent: Agent, run: ReplayRun, judged: boolean): Promise<ReplayRun> {
  if (run.error !== null) throw new Error(run.error ?? 'missing run outcome')
  const problem = checkpointProblem(replay, run.steps, judged)
  if (problem) throw new Error(problem)
  const steps = await replayRecorded(replay, agent, run.steps)
  const rules = gradeReplay(replay, steps)
  const records = steps.map((step, i) => {
    const saved = run.steps[i]
    if (
      !saved ||
      saved.label !== step.label ||
      saved.isStatusFailed !== step.isStatusFailed ||
      saved.page !== step.text
    )
      throw new Error(`cannot reproduce saved step "${step.label}"`)
    for (const [n, call] of saved.calls.entries()) {
      if ('appliedStatus' in call && !isDeepStrictEqual(call.appliedStatus, step.calls[n]?.appliedStatus))
        throw new Error(`different applied Status answer at "${step.label}"`)
    }
    const graded = rules[i]
    if (!graded) throw new Error(`no fixed-rule grades for "${step.label}"`)
    return { ...saved, calls: step.calls, rules: graded }
  })
  return { ...run, steps: records }
}

async function regrade(paths: string[]): Promise<number> {
  if (!paths.length) throw new Error('supply at least one Status receipt')
  const seen = new Set<string>()
  const cases = new Map<Replay, GradedCase>()
  const agents = new Set<Agent>()
  let texts: Receipt['texts'] | undefined
  const cliVersions = new Map<Agent, string>()
  for (const path of paths) {
    const receipt: Receipt = JSON.parse(readFileSync(path, 'utf8'))
    if (receipt.suite !== 'status' || !Array.isArray(receipt.args) || !Array.isArray(receipt.results))
      throw new Error(`${path}: expected a Status replay receipt with its run arguments and results`)
    if (receipt.stopped !== null && typeof receipt.stopped !== 'string') throw new Error(`${path}: missing stop status`)
    if (receipt.stopped !== null) {
      console.error(`stopped: ${receipt.stopped}`)
      return 3
    }
    const plan = statusSelection(receipt.args)
    if (paths.length > 1) {
      if (!receipt.texts?.runner || !receipt.texts.models || (texts && !isDeepStrictEqual(texts, receipt.texts)))
        throw new Error('cannot combine receipts with missing or different runner, model or prompt hashes')
      texts = receipt.texts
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
          if (!run) throw new Error(`missing recorded run ${id}`)
          byId.delete(id)
          try {
            group.runs.push(await regradeRun(replay, agent, run, plan.values.judge))
          } catch (error) {
            throw new Error(`${id}: ${error instanceof Error ? error.message : error}`)
          }
        }
      }
    }
    if (byId.size) throw new Error(`unexpected recorded run ${byId.keys().next().value}`)
  }

  const groups = [...cases.values()]
  const tests = layerTests(groups, [...agents], false)
  for (const line of layerLines(tests)) console.log(line)
  const holds = holdFailures(groups)
  console.log(`code holds: ${holds.length === 0 ? 'none failed' : `${holds.length} failed`}`)
  for (const h of holds) console.log(`  x ${h}`)
  const known = knownFailing(groups)
  if (known.length > 0) console.log(`known failing: ${known.join('; ')}`)
  const passing = passingUntils(groups)
  if (passing.length > 0) console.log(`passed in every run, so its until may be stale: ${passing.join('; ')}`)
  const pages = groups.reduce((n, c) => n + c.runs.reduce((s, r) => s + r.steps.length, 0), 0)
  console.log(`Regraded ${seen.size} runs, ${pages} pages (fixed rules and code holds).`)
  const blocked = tests.some(isBlocking) || holds.length > 0
  console.log(blocked ? 'blocked' : 'passes')
  return blocked ? 1 : 0
}

try {
  process.exitCode = await regrade(process.argv.slice(2))
} catch (error) {
  console.error(`not graded: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 2
}
