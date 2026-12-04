/**
 * Grades the runs in Status results files again from their recorded answers, with the current rules and the release
 * report's layers, bar and code holds. It makes no model call and runs no judge, so judge checks are left out. A run
 * whose replay changed since it was recorded is reported and skipped.
 *
 * Usage: node status-regrade.mjs <results.json>...
 */
import { readFileSync } from 'node:fs'

import { gradeReplay } from './status-grade'
import { replayRecorded } from './status-recorded'
import type { Agent, CallLog } from './status-replay'
import { REPLAYS } from './status-replays'
import { holdFailures, isBlocking, knownFailing, layerLines, layerTests, passingUntils } from './status-report'
import type { GradedCase, ReplayRun } from './status-report'

type RecordedRun = { agent: Agent; name: string; run: number; steps: { calls: CallLog[] }[] }

const runs = process.argv
  .slice(2)
  .flatMap(path => (JSON.parse(readFileSync(path, 'utf8')) as { results: RecordedRun[] }).results)
  .filter(r => r.steps.length > 0)

const graded: ReplayRun[] = []
for (const run of runs) {
  const replay = REPLAYS.find(r => r.name === run.name)
  if (!replay) {
    console.log(`skipped ${run.agent} ${run.name} run ${run.run}: no such replay now`)
    continue
  }
  const steps = await replayRecorded(replay, run.agent, run.steps).catch((e: Error) => e)
  if (steps instanceof Error) {
    console.log(`skipped ${run.agent} ${run.name} run ${run.run}: ${steps.message}`)
    continue
  }
  const rules = gradeReplay(replay, steps)
  graded.push({
    agent: run.agent,
    name: run.name,
    run: run.run,
    error: null,
    steps: steps.map((s, i) => ({
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      rules: rules[i]!,
    })),
  })
}

const cases: GradedCase[] = REPLAYS.map(replay => ({
  replay,
  runs: graded.filter(r => r.name === replay.name),
})).filter(c => c.runs.length > 0)
const agents = [...new Set(graded.map(r => r.agent as Agent))]
const tests = layerTests(cases, agents, false)
for (const line of layerLines(tests)) console.log(line)
const holds = holdFailures(cases)
console.log(`code holds: ${holds.length === 0 ? 'none failed' : `${holds.length} failed`}`)
for (const h of holds) console.log(`  x ${h}`)
const known = knownFailing(cases)
if (known.length > 0) console.log(`known failing: ${known.join('; ')}`)
const passing = passingUntils(cases)
if (passing.length > 0) console.log(`passed in every run, so its until may be stale: ${passing.join('; ')}`)
console.log(tests.some(isBlocking) || holds.length > 0 ? 'blocked' : 'passes')
