import { alphaPerTest, blockAt, interval, TOLERANCE } from './status-bar'
import type { Family } from './status-bar'
import { tally } from './status-grade'
import { JUDGE_CHECKS, parseJudgeAnswer } from './status-judge'
import type { JudgeVerdict } from './status-judge'
import type { Replay, StepResult } from './status-replay'
import type { Agent } from './model-agents'
import { RULES } from './status-rules'
import type { RuleResult } from './status-rules'

export type StepRecord = {
  label: string
  page: string
  calls: StepResult['calls']
  isStatusFailed: boolean
  isOperationalFailure?: boolean
  rules: RuleResult[]
  judge?: { answer: string | null; verdicts: JudgeVerdict[] | null }
}

type CheckpointIssue = { kind: 'unreadable' | 'invalid'; message: string }

/**
 * Checks every step's judge evidence. Returns `'invalid'` for wrong evidence (unexpected judge evidence on an unjudged,
 * non-checkpoint, or muted step; missing judge verdicts; or saved verdicts that disagree with the answer) and
 * `'unreadable'` when the judge returned text `parseJudgeAnswer` could not read (`verdicts: null`). Invalid evidence
 * takes precedence over an unreadable answer on another step.
 */
export function checkpointIssue(replay: Replay, steps: StepRecord[], judged: boolean): CheckpointIssue | null {
  let muted = false
  let unreadable: CheckpointIssue | null = null
  for (const [i, step] of replay.steps.entries()) {
    if (steps[i]?.isOperationalFailure) muted = true
    const judge = steps[i]?.judge
    if (!judged || !step.checkpoint || muted) {
      if (judge !== undefined) return { kind: 'invalid', message: `unexpected judge evidence at "${step.label}"` }
      continue
    }
    const parsed = typeof judge?.answer === 'string' ? parseJudgeAnswer(judge.answer) : null
    const saved = judge?.verdicts
    if (typeof judge?.answer === 'string' && parsed === null && saved === null) {
      unreadable ??= { kind: 'unreadable', message: `unreadable judge answer at "${step.label}"` }
      continue
    }
    const complete =
      parsed &&
      Array.isArray(saved) &&
      saved.length === parsed.length &&
      parsed.every(
        v => v.fact.length > 0 && saved.some(s => s?.check === v.check && s.verdict === v.verdict && s.fact === v.fact),
      )
    if (!complete) return { kind: 'invalid', message: `missing or invalid judge verdicts at "${step.label}"` }
  }
  return unreadable
}

export function checkpointProblem(replay: Replay, steps: StepRecord[], judged: boolean): string | null {
  return checkpointIssue(replay, steps, judged)?.message ?? null
}

/** Status suite exit precedence: 3 stopped > 1 blocking rule/hold failure > 2 incomplete/ungraded/CLI change > 0 pass. */
export const statusExitCode = (s: {
  stopped: string | null
  isFailed: boolean
  hasIncomplete: boolean
}): 0 | 1 | 2 | 3 => (s.stopped !== null ? 3 : s.isFailed ? 1 : s.hasIncomplete ? 2 : 0)

/** One run of a case, as the report reads it. The runner's records hold more. */
export type ReplayRun = { agent: string; name: string; run: number; error: string | null; steps: StepRecord[] }

/** A case and the runs of it that could be graded. */
export type GradedCase = { replay: Replay; runs: ReplayRun[] }

/** One test of the pass bar: a share of failures, which blocks at `blocksAt` failures or more. */
type LayerTest = { family: Family; name: string; failures: number; n: number; p0: number; blocksAt: number }

type Tally = 'pass' | 'fail' | null

const RULE_IDS = new Set(RULES.map(r => r.id))
const JUDGE_ONLY = new Set<string>(JUDGE_CHECKS.map(c => c.id).filter(id => !RULE_IDS.has(id)))
const FAMILIES: Family[] = ['replay', 'short', 'spread', 'judge']

/** A step as the replay tables in `docs/status-replays.md` name it: by its call's number, or by its label. */
export function stepName(replay: Replay, i: number): string {
  const step = replay.steps[i]!

  return step.call ? `step ${replay.steps.slice(0, i + 1).filter(s => s.call).length}` : `"${step.label}"`
}

function toleranceOf(id: string): number {
  if (id === 'goal-when-clear') return TOLERANCE.missedGoal

  return JUDGE_ONLY.has(id) ? TOLERANCE.judgeCheck : TOLERANCE.modelRule
}

/** A judge check at one checkpoint, counted once: a failure the run's checkpoint before also had is carried. */
function judgeTally(run: ReplayRun, i: number, check: string): Tally {
  const verdictAt = (n: number) => run.steps[n]?.judge?.verdicts?.find(v => v.check === check)?.verdict ?? null
  const verdict = verdictAt(i)
  if (verdict !== 'fail') return verdict === 'pass' ? 'pass' : null
  let before = i - 1
  while (before >= 0 && !run.steps[before]!.judge?.verdicts) before--

  return before >= 0 && verdictAt(before) === 'fail' ? null : 'fail'
}

function tallyOf(run: ReplayRun, i: number, id: string): Tally {
  if (JUDGE_ONLY.has(id)) return judgeTally(run, i, id)
  const r = run.steps[i]?.rules.find(x => x.rule === id)

  return r ? tally(r) : null
}

/** The step targets no run could grade, because they are judge checks and the run had no judge. */
export function unjudgedTargets(cases: GradedCase[], isJudged: boolean): string[] {
  if (isJudged) return []

  return cases.flatMap(({ replay }) =>
    replay.steps.flatMap((step, i) =>
      (step.targets ?? []).filter(t => JUDGE_ONLY.has(t)).map(t => `${replay.name} ${stepName(replay, i)} ${t}`),
    ),
  )
}

/** What a rule or judge check waits on at a step, from the step's `until`, or undefined when it waits on nothing. */
const untilAt = (replay: Replay, i: number, id: string) => replay.steps[i]?.until?.[id]

/**
 * Every test of the four layers. A replay step's target pools the selected models' runs; a short case's is judged per
 * model.
 * The spread layer pools each rule over a model's whole run, and the judge layer each check over its checkpoints.
 * Rules that wait on a change not built yet, and code holds, are in no layer. A target at a step that waits on a change
 * is in no target layer, and a judge check there is in no judge layer. A rule there still counts in its spread.
 */
export function layerTests(cases: GradedCase[], agents: Agent[], isJudged: boolean): LayerTest[] {
  const isWaiting = (id: string) => RULES.find(r => r.id === id)?.until !== undefined
  const drafts: { family: Family; name: string; id: string; tallies: Tally[] }[] = []
  for (const { replay, runs } of cases)
    for (const [i, step] of replay.steps.entries())
      for (const t of step.targets ?? []) {
        if (isWaiting(t) || untilAt(replay, i, t) || (JUDGE_ONLY.has(t) && !isJudged)) continue
        const name = `${replay.name} ${stepName(replay, i)} ${t}`
        const groups = replay.isShort ? agents.map(a => runs.filter(r => r.agent === a)) : [runs]
        for (const [g, group] of groups.entries())
          drafts.push({
            family: replay.isShort ? 'short' : 'replay',
            name: replay.isShort ? `${agents[g]} ${name}` : name,
            id: t,
            tallies: group.map(r => tallyOf(r, i, t)),
          })
      }
  for (const agent of agents) {
    const mine = cases.flatMap(c => c.runs.filter(r => r.agent === agent))
    for (const rule of RULES.filter(r => !r.isHold && r.until === undefined))
      drafts.push({
        family: 'spread',
        name: `${agent} ${rule.id}`,
        id: rule.id,
        tallies: mine.flatMap(r => r.steps.map((_, i) => tallyOf(r, i, rule.id))),
      })
    if (!isJudged) continue
    for (const check of JUDGE_CHECKS)
      drafts.push({
        family: 'judge',
        name: `${agent} ${check.id}`,
        id: check.id,
        tallies: cases.flatMap(({ replay, runs }) =>
          runs
            .filter(r => r.agent === agent)
            .flatMap(r => r.steps.map((_, i) => (untilAt(replay, i, check.id) ? null : judgeTally(r, i, check.id)))),
        ),
      })
  }

  return drafts.map(d => {
    const n = d.tallies.filter(t => t !== null).length
    const p0 = d.family === 'judge' ? TOLERANCE.judgeCheck : toleranceOf(d.id)
    const alpha = alphaPerTest(d.family, drafts.filter(x => x.family === d.family).length)

    return {
      family: d.family,
      name: d.name,
      failures: d.tallies.filter(t => t === 'fail').length,
      n,
      p0,
      blocksAt: blockAt(n, p0, alpha),
    }
  })
}

export const isBlocking = (t: LayerTest) => t.failures >= t.blocksAt

/** Each code hold that failed, in any run at any step. Any one blocks. */
export function holdFailures(cases: GradedCase[]): string[] {
  return cases.flatMap(({ replay, runs }) =>
    runs.flatMap(run =>
      run.steps.flatMap((s, i) =>
        s.rules
          .filter(r => r.isHold && r.failures.length > 0)
          .map(
            r =>
              `${run.agent} ${replay.name} run ${run.run} ${stepName(replay, i)} ${r.rule}: ${r.failures.join('; ')}`,
          ),
      ),
    ),
  )
}

/**
 * The rules, and the rules and judge checks at a step, that wait on a change not built yet and failed somewhere, with
 * what they wait on.
 */
export function knownFailing(cases: GradedCase[]): string[] {
  const rules = cases.flatMap(c =>
    c.runs.flatMap(r =>
      r.steps.flatMap(s => s.rules.filter(x => x.until && x.failures.length).map(x => `${x.rule}, until ${x.until}`)),
    ),
  )
  const atSteps = cases.flatMap(({ replay, runs }) =>
    runs.flatMap(r =>
      r.steps.flatMap((s, i) => {
        const failed = [
          ...s.rules.filter(x => x.failures.length > 0).map(x => x.rule),
          ...(s.judge?.verdicts ?? []).filter(v => v.verdict === 'fail').map(v => v.check),
        ]
        return failed
          .filter(id => untilAt(replay, i, id))
          .map(id => `${id} at ${replay.name} ${stepName(replay, i)}, until ${untilAt(replay, i, id)}`)
      }),
    ),
  )

  return [...new Set([...rules, ...atSteps])]
}

/**
 * Each target a step's `until` names that some run graded and no run failed, so the change it waits on may have landed.
 * One clean batch can be luck, so it blocks nothing.
 */
export function passingUntils(cases: GradedCase[]): string[] {
  return cases.flatMap(({ replay, runs }) =>
    replay.steps.flatMap((step, i) =>
      Object.keys(step.until ?? {})
        .filter(id => {
          const tallies = runs.map(r => tallyOf(r, i, id)).filter(t => t !== null)
          return tallies.length > 0 && !tallies.includes('fail')
        })
        .map(id => `${id} at ${replay.name} ${stepName(replay, i)}`),
    ),
  )
}

/** Each step where a rule left notes, with how many of the model's runs did. Counted toward no bar. */
export function noteLines(cases: GradedCase[], agents: Agent[]): string[] {
  return cases.flatMap(({ replay, runs }) =>
    replay.steps.flatMap((_, i) =>
      RULES.filter(rule => rule.notes).flatMap(rule =>
        agents.flatMap(agent => {
          const mine = runs.filter(r => r.agent === agent)
          const noted = mine.flatMap(r => {
            const notes = r.steps[i]?.rules.find(x => x.rule === rule.id)?.notes
            return notes ? [notes] : []
          })
          if (noted.length === 0) return []
          const where = `${agent} ${replay.name} ${stepName(replay, i)} ${rule.id}`
          return [`${where}: ${noted.length} of ${mine.length} runs, such as ${noted[0]?.join('; ')}`]
        }),
      ),
    ),
  )
}

/** How many of each model's Status calls the host had to ask again for a readable answer. Counted toward no bar. */
export function reasks(cases: GradedCase[], agent: Agent): { reasked: number; calls: number } {
  const calls = cases.flatMap(c =>
    c.runs.filter(r => r.agent === agent).flatMap(r => r.steps.flatMap(s => s.calls.filter(x => x.kind === 'status'))),
  )

  return { reasked: calls.filter(c => c.answers.length > 1).length, calls: calls.length }
}

const share = (x: number) => x.toFixed(2)

/** Every test by layer, one line each: its failures, `n`, 95% interval and blocking count. */
export function layerLines(tests: LayerTest[]): string[] {
  return FAMILIES.flatMap(family => {
    const mine = tests.filter(t => t.family === family)
    if (mine.length === 0) return []
    return [
      `${family}: ${mine.length} tests`,
      ...mine.map(t => {
        const [low, high] = interval(t.failures, t.n)
        const mark = isBlocking(t) ? 'x ' : t.n > 0 && t.failures / t.n > t.p0 ? 'for reading' : 'ok'
        const blocks = t.blocksAt > t.n ? 'cannot block' : `blocks at ${t.blocksAt}`
        return `  ${mark} ${t.name}: ${t.failures} of ${t.n} (95%: ${share(low)}-${share(high)}, p0 ${t.p0}), ${blocks}`
      }),
    ]
  })
}
