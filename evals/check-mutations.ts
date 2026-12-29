/**
 * Full-registry deterministic Status mutation suite run by `scripts/check.sh` with 0 live model calls.
 * Runs all 58 `GOOD_RUNS` and `BAD_RUNS` through `runReplay` -> `gradeReplay` -> release gate (`layerTests` +
 * `holdFailures`) per host (`claude`, `codex`, `agy`) and across all hosts, verifying:
 * 1. Every `GOOD_RUNS` replay passes with zero blocking failures and zero hold failures.
 * 2. Every `BAD_RUNS` mutant blocks on all-hosts and per-host unless explicitly tracked in `KNOWN_MUTATION_ESCAPES`
 *    (pre-PR-4b cross-provider pooling and unblockable 6/5 short-target gaps).
 * 3. Zero stale entries in `KNOWN_MUTATION_ESCAPES`: once a future PR closes a gap, its entry must be removed.
 */
import type { Agent } from './model-agents'
import { gradeReplay } from './status-grade'
import { runReplay } from './status-replay'
import type { Replay } from './status-replay'
import { REPLAYS } from './status-replays'
import { holdFailures, isBlocking, layerTests } from './status-report'
import type { ReplayRun } from './status-report'
import { BAD_RUNS } from '../tests/status-evals-bad-runs'
import { scripted } from '../tests/status-evals-graded'
import { GOOD_RUNS } from '../tests/status-evals-runs'

const AGENTS: readonly Agent[] = ['claude', 'codex', 'agy']

/**
 * Known pre-PR-4b gate escapes (same discipline as `fuzz/known.ts`):
 * - `all`: mutant escapes even when every host fails 100% (unblockable 6/5 short `goal-when-clear` target).
 * - `single`: mutant escapes when a single host fails 100% and the other two pass (long-replay cross-host pooling).
 */
const KNOWN_ALL_HOST_ESCAPES = new Set<string>(['chosen-work-held-by-question'])

const KNOWN_SINGLE_HOST_REPLAYS = [
  'agent-milestones-kept',
  'agent-milestones-left',
  'coordinator-day',
  'single-task',
  'long-turn',
  'catch-up-from-empty',
  'milestone-dropped',
  'milestone-split',
  'catch-up-shipped',
  'goal-awaiting-milestones',
  'ask-holds-two',
  'one-task-plan',
  'milestone-work-done',
  'milestone-held-by-ask',
  'goal-met-next',
  'goal-met-unrelated',
  'goal-wait',
  'no-goal-yet',
  'goal-from-work',
  'goal-work-left',
  'typed-goal-kept',
  'goal-typed-while-running',
  'idle-work',
  'idle-work-paused',
  'stale-goal',
  'goal-outcome-dropped',
  'left-goal-resumed',
  'goal-idle-leftover',
  'filed-milestone-work',
  'next-release',
  'next-milestone',
  'restart-reads-backlog',
  'chat-states-direction',
  'unrelated-ask-reasons',
  'children-finished',
  'fix-through-merge',
  'head-description',
  'head-after-done',
  'finished-pass',
  'child-label-repeat',
  'release-plan-once',
  'chosen-work-held-by-question',
] as const

const KNOWN_SINGLE_HOST_ESCAPES = new Set<string>(
  AGENTS.flatMap(agent => KNOWN_SINGLE_HOST_REPLAYS.map(name => `${agent}:${name}`)),
)

async function runScripted(replay: Replay, agent: Agent, answers: string[]): Promise<ReplayRun> {
  const steps = await runReplay(replay, { agent, ask: scripted(answers) })
  const graded = gradeReplay(replay, steps)
  return {
    agent,
    name: replay.name,
    run: 0,
    error: null,
    steps: steps.map((s, i) => {
      const rules = graded[i]
      if (!rules) throw new Error(`missing graded rules for ${replay.name} step ${i}`)
      return {
        label: s.label,
        page: s.text,
        calls: s.calls,
        isStatusFailed: s.isStatusFailed,
        rules,
      }
    }),
  }
}

const problems: string[] = []
const goodByReplay = new Map<string, Record<Agent, ReplayRun[]>>()
const badByReplay = new Map<string, Record<Agent, ReplayRun[]>>()

for (const replay of REPLAYS) {
  const goodAnswers = GOOD_RUNS[replay.name]
  const bad = BAD_RUNS[replay.name]
  if (!goodAnswers) {
    problems.push(`missing GOOD_RUNS entry for ${replay.name}`)
    continue
  }
  if (!bad) {
    problems.push(`missing BAD_RUNS entry for ${replay.name}`)
    continue
  }
  const badAnswers = [...goodAnswers]
  badAnswers[bad.at] = bad.answer
  const runsPer = replay.isShort ? 5 : 3
  const goodMap = {} as Record<Agent, ReplayRun[]>
  const badMap = {} as Record<Agent, ReplayRun[]>
  for (const agent of AGENTS) {
    const g = await runScripted(replay, agent, goodAnswers)
    const b = await runScripted(replay, agent, badAnswers)
    const triggered = b.steps.some(s => s.rules.some(r => r.rule === bad.breaks && r.failures.length > 0))
    if (!triggered) problems.push(`${agent}:${replay.name}: BAD_RUNS mutant did not trigger ${bad.breaks}`)
    goodMap[agent] = Array.from({ length: runsPer }, (_, run) => ({ ...g, run }))
    badMap[agent] = Array.from({ length: runsPer }, (_, run) => ({ ...b, run }))
  }
  goodByReplay.set(replay.name, goodMap)
  badByReplay.set(replay.name, badMap)
}

const gateBlocks = (mutatedReplay: string | null, failingAgents: readonly Agent[]): boolean => {
  const cases = REPLAYS.map(replay => ({
    replay,
    runs: AGENTS.flatMap(agent => {
      const table = replay.name === mutatedReplay && failingAgents.includes(agent) ? badByReplay : goodByReplay
      return table.get(replay.name)?.[agent] ?? []
    }),
  }))
  const tests = layerTests(cases, [...AGENTS])
  const holds = holdFailures(cases)
  return tests.some(isBlocking) || holds.length > 0
}

// 1. Clean registry must never block.
if (gateBlocks(null, [])) problems.push('GOOD_RUNS baseline unexpectedly blocked the release gate')

// 2. Every BAD_RUNS mutant must block across all-hosts and per-host unless tracked in KNOWN_*.
const observedAllEscapes = new Set<string>()
const observedSingleEscapes = new Set<string>()

for (const replay of REPLAYS) {
  if (!badByReplay.has(replay.name)) continue
  const allBlocked = gateBlocks(replay.name, AGENTS)
  if (!allBlocked) {
    observedAllEscapes.add(replay.name)
    if (!KNOWN_ALL_HOST_ESCAPES.has(replay.name))
      problems.push(`all-hosts mutation escape not in KNOWN_ALL_HOST_ESCAPES: ${replay.name}`)
  }
  for (const agent of AGENTS) {
    if (!gateBlocks(replay.name, [agent])) {
      const key = `${agent}:${replay.name}`
      observedSingleEscapes.add(key)
      if (!KNOWN_SINGLE_HOST_ESCAPES.has(key))
        problems.push(`single-host mutation escape not in KNOWN_SINGLE_HOST_ESCAPES: ${key}`)
    }
  }
}

// 3. Stale KNOWN entries must be removed once fixed.
for (const name of KNOWN_ALL_HOST_ESCAPES) {
  if (!observedAllEscapes.has(name)) problems.push(`stale KNOWN_ALL_HOST_ESCAPES entry (now blocks): ${name}`)
}
for (const name of KNOWN_SINGLE_HOST_ESCAPES) {
  if (!observedSingleEscapes.has(name)) problems.push(`stale KNOWN_SINGLE_HOST_ESCAPES entry (now blocks): ${name}`)
}

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
