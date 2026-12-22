import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownCode, stampedCode } from './code-stamp'
import type { CallBudget, HostCircuitBreaker } from './eval-budget'
import { IsolationError } from './eval-errors'
import { isAuthOrQuotaError } from './eval-isolation'
import { sha256 } from './eval-receipts'
import type { Provenance } from './eval-receipts'
import { selectNamed } from './selection'

/** The repo: `scripts/eval.sh` names it, since the runners run as bundles in a temporary folder. */
const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()
/** Calls that fail before a model answers are tried this many more times, after a wait that grows each time. */
const RETRIES = 2
const RETRY_WAIT_MS = 10_000
const PARALLEL = 6

export type Run = {
  agent: string
  name: string
  run: number
  /** The model that answered, as the agent reported it. Null when the agent does not say, as Codex does not. */
  model: string | null
  /** The model the runner asked for. */
  requested: string
  /** Why the run could not be graded: the call failed, timed out, or answered with nothing. */
  error: string | null
  /** The same call would fail the same way again, so `runJobs` does not retry the run. */
  repeatsOnRetry?: boolean
  /** Auth, quota, rate-limit, spend-cap, or provider outage (feeds the per-host circuit breaker). */
  isOutage?: boolean
  /** Partial-run incompleteness (e.g. a later Status operational or judge failure); keeps earlier steps graded without resetting the breaker. */
  incompleteReason?: string | null
  failed: string[]
  attempts: number
  /** Each earlier attempt that could not be graded, as its full record. */
  earlier: object[]
  durationMs: number
}

/**
 * Throws for an unknown case name, for a selection with no cases, and for a check whose pattern is not a valid
 * regular expression, so a typo fails before any model call.
 */
export function selectCases<C extends { name: string; checks: object[] }>(all: C[], names: string[] | undefined): C[] {
  const chosen = selectNamed(all, names, 'case')
  if (chosen.length === 0) throw new Error('No cases to run')
  for (const c of chosen)
    for (const check of c.checks)
      for (const value of Object.values(check).flatMap(v => (v && typeof v === 'object' ? Object.values(v) : [v])))
        if (typeof value === 'string') {
          try {
            new RegExp(value, 'i')
          } catch (e) {
            throw new Error(`${c.name}: ${String(e)}`)
          }
        }

  return chosen
}

/**
 * The cases in every JSON file of `folder`, each a list of cases or one case, and the files' text for the results file
 * to hash. Files are read in name order, so a folder always gives the same cases in the same order, and the same hash.
 */
export function readCases<C>(folder: string): { cases: C[]; text: string } {
  const texts = readdirSync(folder)
    .filter(name => name.endsWith('.json'))
    .toSorted()
    .map(name => readFileSync(join(folder, name), 'utf8'))

  return {
    cases: texts.flatMap(text => {
      const data = JSON.parse(text)
      return Array.isArray(data) ? data : [data]
    }),
    text: texts.join(''),
  }
}

export function runCount(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--runs must be a positive whole number, not ${value}`)

  return n
}

/** `unrun` builds the result for a run that could not be graded, from why. */
export type Job<R extends Run> = { agent?: string; go: () => Promise<R>; unrun: (error: string) => R }

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Runs each job, `PARALLEL` at a time, and retries one whose call failed up to `retries` times, unless the run says
 * a retry would fail the same way. A job that throws becomes a run that could not be graded. An `IsolationError` is
 * never retried: it starts no more jobs, and its message is returned as `stopped`. Optional `budget` and `breaker`
 * cap total calls and stop hammering an agent after repeated auth/quota outages.
 */
export async function runJobs<R extends Run>(
  jobs: Job<R>[],
  onResult: (results: R[]) => void,
  retries = RETRIES,
  opts?: { budget?: CallBudget; breaker?: HostCircuitBreaker },
): Promise<{ results: R[]; stopped: string | null }> {
  const results: R[] = []
  let stopped: string | null = null
  let next = 0
  const attempt = async (job: Job<R>): Promise<R> => {
    if (job.agent && opts?.breaker?.isOpen(job.agent))
      return {
        ...job.unrun(`${job.agent} circuit breaker open after repeated auth/quota failures`),
        repeatsOnRetry: true,
        isOutage: true,
      }
    if (opts?.budget && !opts.budget.reserve(1))
      return {
        ...job.unrun(`call budget exceeded (${opts.budget.max} calls)`),
        repeatsOnRetry: true,
        isOutage: true,
      }
    const started = Date.now()
    try {
      const res = { ...(await job.go()), durationMs: Date.now() - started }
      if (job.agent) {
        if (res.error && res.isOutage) opts?.breaker?.recordFailure(job.agent)
        else if (!res.error && !res.incompleteReason) opts?.breaker?.recordSuccess(job.agent)
      }
      return res
    } catch (e) {
      if (e instanceof IsolationError) throw e
      const msg = `the runner threw: ${String(e)}`
      const isOutage = isAuthOrQuotaError(msg)
      if (job.agent && isOutage) opts?.breaker?.recordFailure(job.agent)
      return { ...job.unrun(msg), ...(isOutage ? { isOutage: true, repeatsOnRetry: true } : {}) }
    }
  }
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < jobs.length && stopped === null) {
        const job = jobs[next++]!
        try {
          let r = await attempt(job)
          const earlier: object[] = []
          for (let tries = 1; r.error && !r.repeatsOnRetry && tries <= retries && stopped === null; tries++) {
            await wait(RETRY_WAIT_MS * tries)
            if (stopped !== null) break
            earlier.push(r)
            r = await attempt(job)
          }
          results.push({ ...r, attempts: earlier.length + 1, earlier })
        } catch (e) {
          stopped = String(e)
          results.push(job.unrun(`stopped the run: ${String(e)}`))
        }
        onResult(results)
      }
    }),
  )

  return { results, stopped }
}

/**
 * SHA-256 hashes of a case, of the text its agent's model reads for it, and of how the run is made and graded: the
 * agent's settings and the grading code, as `gradingCode` gives it.
 */
type Stamp = { case: string; read: string; grade: string }
/** Keyed `<agent> <case>`. */
export type Stamps = Record<string, Stamp>

export function stamp(c: object, read: string[], grade: string[]): Stamp {
  return { case: sha256(JSON.stringify(c)), read: sha256(read.join('\0')), grade: sha256(grade.join('\0')) }
}

const repoText = (path: string): string | null => {
  const full = join(ROOT, path)
  return existsSync(full) && statSync(full).isFile() ? readFileSync(full, 'utf8') : null
}

/** The code that runs from `entries`, as `stampedCode` gives it, from this repo's files. */
export const gradingCode = (entries: string[]): string => stampedCode(entries, repoText)

/** One repo file's own code, or its declarations of `names`, as `ownCode` gives it. */
export function fileCode(path: string, names?: string[]): string {
  const source = repoText(path)
  if (source === null) throw new Error(`${path} is not a file`)

  return ownCode(path, source, names)
}

/**
 * A case's pass count from a run long enough to judge later runs by, keyed `<agent> <case>`, with the stamp of the
 * case, text and grading it was set on. Baselines saved before stamps have none.
 */
type Baseline = { passed: number; runs: number; commit: string; date: string; models: string[] } & Partial<Stamp>
type Baselines = Record<string, Baseline>

const BASELINES = join(ROOT, 'evals', 'baselines.json')
/**
 * A later run is below a baseline when a pass count that low would happen less often than this by chance. At 0.05, a
 * 20 of 20 baseline flagged 6 of 8, which a case passing 95% of the time scores in 6% of runs.
 */
const BELOW = 0.01

export function readBaselines(suite: string): Baselines {
  if (!existsSync(BASELINES)) return {}
  const all: Record<string, Baselines> = JSON.parse(readFileSync(BASELINES, 'utf8'))

  return all[suite] ?? {}
}

/** The fewest graded runs a baseline is set from. */
const BASELINE_RUNS = 20

/**
 * Saves the counts of the selected cases as their baselines, replacing each one's earlier baseline. A case with fewer
 * than `BASELINE_RUNS` runs, or with a run that could not be graded, keeps its earlier baseline. Returns why each such
 * case was skipped.
 */
function writeBaselines(suite: string, about: Provenance, results: Run[], stamps: Stamps): string[] {
  const all: Record<string, Baselines> = existsSync(BASELINES) ? JSON.parse(readFileSync(BASELINES, 'utf8')) : {}
  const mine = { ...all[suite] }
  const skipped: string[] = []
  for (const key of new Set(results.map(r => `${r.agent} ${r.name}`).filter(k => stamps[k] !== undefined))) {
    const runs = results.filter(r => `${r.agent} ${r.name}` === key)
    if (runs.some(r => r.error !== null)) {
      skipped.push(`${key}: a run could not be graded`)
      continue
    }
    if (runs.length < BASELINE_RUNS) {
      skipped.push(`${key}: ${runs.length} runs, fewer than ${BASELINE_RUNS}`)
      continue
    }
    mine[key] = {
      passed: runs.filter(r => !r.error && r.failed.length === 0).length,
      runs: runs.length,
      commit: about.commit,
      date: about.date,
      models: [...new Set(runs.map(modelOf))],
      ...stamps[key]!,
    }
  }
  writeFileSync(BASELINES, `${JSON.stringify({ ...all, [suite]: mine }, null, 2)}\n`)

  return skipped
}

const modelOf = (r: Run) => r.model ?? `${r.requested} (requested)`

/** P(X <= passed) for X ~ Binomial(runs, rate), summed in logs so a long run does not underflow to 0. */
function chanceOfAtMost(passed: number, runs: number, rate: number): number {
  let sum = 0
  let logTerm = runs * Math.log(1 - rate)
  for (let k = 0; k <= passed; k++) {
    sum += Math.exp(logTerm)
    logTerm += Math.log(runs - k) - Math.log(k + 1) + Math.log(rate) - Math.log(1 - rate)
  }

  return Math.min(1, sum)
}

/**
 * Whether a pass count is unlikely under the baseline's rate. The rate is smoothed, (passed + 1) / (runs + 2), so a
 * baseline of 20 of 20 does not flag every later miss.
 */
function isBelowBaseline(passed: number, runs: number, b: Baseline): boolean {
  const rate = (b.passed + 1) / (b.runs + 2)

  return chanceOfAtMost(passed, runs, rate) < BELOW
}

/** Why a baseline no longer describes what this run tests, or null when it still does. */
function lapsed(b: Baseline, now: Stamp | undefined): string | null {
  if (b.case === undefined || b.read === undefined || b.grade === undefined)
    return 'it has no hash of its case, text and grading'
  if (b.case !== now?.case) return 'its case changed since it was set'
  if (b.read !== now.read) return 'the text the model reads changed since it was set'
  if (b.grade !== now.grade) return 'its grading or run settings changed since it was set'

  return null
}

type Verdict = 'pass' | 'fail' | 'not run'

/**
 * Prints each case's result and returns the run's verdict: 'fail' when a graded case failed or cannot pass even if
 * every missing run succeeded, else 'not run' when a case had a run that could not be graded, else 'pass'.
 */
export function report<C extends { name: string; min?: Partial<Record<string, number>> }>(
  agents: string[],
  cases: C[],
  results: Run[],
  /** The runs each case needs graded. Runs from `--with` count, so a rerun can make up an earlier failed call. */
  runs: number,
  min: number,
  baselines: Baselines,
  stamps: Stamps,
  extra: (agent: string, c: C, mine: Run[]) => string = () => '',
): Verdict {
  let isFailing = false
  let isUnrun = false
  for (const agent of agents)
    for (const c of cases) {
      const mine = results.filter(r => r.agent === agent && r.name === c.name)
      const unrun = mine.filter(r => r.error)
      const graded = mine.filter(r => !r.error)
      const passed = graded.filter(r => r.failed.length === 0).length
      const reported = [...new Set(mine.map(r => r.model).filter(Boolean))]
      const models = reported.length > 0 ? reported.join(', ') : `requested ${mine[0]?.requested ?? 'unknown model'}`
      const note = extra(agent, c, mine)
      if (graded.length < runs) {
        isUnrun = true
        const threshold = c.min?.[agent] ?? min
        const bestPossible = (passed + (runs - graded.length)) / runs
        if (bestPossible < threshold) isFailing = true
        const why =
          mine.length === 0
            ? 'no run finished'
            : `${unrun.length} of ${mine.length} runs could not be graded, so ${graded.length} of the ${runs} needed were; of those, ${passed} passed (${models})${note}`
        console.log(`  ${bestPossible < threshold ? 'x ' : '? '} ${agent} ${c.name}: not run, ${why}`)
        for (const r of unrun) console.log(`       ${r.error}`)
        continue
      }
      const stored = baselines[`${agent} ${c.name}`]
      const isSameModel = stored !== undefined && graded.every(r => stored.models.includes(modelOf(r)))
      const whyLapsed = stored === undefined ? null : lapsed(stored, stamps[`${agent} ${c.name}`])
      const baseline = isSameModel && whyLapsed === null ? stored : undefined
      const isBelow = baseline !== undefined && isBelowBaseline(passed, graded.length, baseline)
      const isPass = passed / graded.length >= (c.min?.[agent] ?? min) && !isBelow
      if (!isPass) isFailing = true
      const against = baseline
        ? `, baseline ${baseline.passed} of ${baseline.runs}${isBelow ? ': below it' : ''}`
        : stored === undefined
          ? ''
          : !isSameModel
            ? `, baseline from ${stored.models.join(', ')} not compared`
            : `, baseline ${stored.passed} of ${stored.runs} not compared: ${whyLapsed}`
      const ungraded = unrun.length > 0 ? `, ${unrun.length} more could not be graded` : ''
      console.log(
        `${isPass ? '  ok' : '  x '} ${agent} ${c.name}: ${passed} of ${graded.length}${ungraded} (${models})${against}${note}`,
      )
      if (!isPass) for (const r of graded) if (r.failed.length > 0) console.log(`       ${r.failed.join('; ')}`)
    }
  if (isFailing && isUnrun)
    console.log('Both failing and ungraded cases occurred (exit 1 takes precedence over exit 2).')

  return isFailing ? 'fail' : isUnrun ? 'not run' : 'pass'
}

export const verdictExitCode = (stopped: string | null, verdict: Verdict): 0 | 1 | 2 | 3 =>
  stopped !== null ? 3 : verdict === 'pass' ? 0 : verdict === 'fail' ? 1 : 2

/**
 * Prints why the run stopped and where its results are, saves the baselines when asked and the run can set them, and
 * exits: 0 passed, 1 a case failed, 2 a case could not be graded, 3 the run stopped.
 */
export function finish(
  about: Provenance,
  path: string,
  results: Run[],
  stopped: string | null,
  verdict: Verdict,
  isSettingBaseline: boolean,
  stamps: Stamps,
): never {
  if (stopped !== null) console.log(`Stopped: ${stopped}`)
  console.log(`Results: ${path}${about.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
  if (isSettingBaseline) {
    const unfit = stopped !== null ? 'the run stopped' : about.isDirty ? 'the tree had uncommitted changes' : null
    if (unfit) console.log(`Saved no baselines: ${unfit}.`)
    else {
      const skipped = writeBaselines(about.suite, about, results, stamps)
      console.log('Saved the baselines of the cases selected.')
      for (const why of skipped) console.log(`  No baseline for ${why}.`)
    }
  }
  process.exit(verdictExitCode(stopped, verdict))
}
