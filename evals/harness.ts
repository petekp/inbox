import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { CallBudget, HostCircuitBreaker } from './eval-budget'
import { IsolationError } from './eval-errors'
import { isAuthOrQuotaError } from './eval-isolation'
import type { Provenance } from './eval-receipts'
import { selectNamed } from './selection'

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
  /** Partial-run incompleteness (e.g. a later Status operational failure); keeps earlier steps graded without resetting the breaker. */
  incompleteReason?: string | null
  failed: string[]
  attempts: number
  /** Each earlier attempt that could not be graded, as its full record. */
  earlier: object[]
  durationMs: number
  /** What the call cost in US dollars, for an agent that reports it. */
  costUsd?: number | null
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

/** How many runs go at once, from `--parallel`. Undefined leaves it to `runJobs`. */
export function parallelCount(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--parallel must be a positive whole number, not ${value}`)

  return n
}

/** `unrun` builds the result for a run that could not be graded, from why. */
export type Job<R extends Run> = { agent?: string; go: () => Promise<R>; unrun: (error: string) => R }

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Runs each job, `parallel` at a time, or `PARALLEL` when not given, and retries one whose call failed up to
 * `retries` times, unless the run says a retry would fail the same way. A job that throws becomes a run that could not be graded. An `IsolationError` is
 * never retried: it starts no more jobs, and its message is returned as `stopped`. Optional `budget` and `breaker`
 * cap total calls and their reported cost, and stop hammering an agent after repeated auth/quota outages.
 */
export async function runJobs<R extends Run>(
  jobs: Job<R>[],
  onResult: (results: R[]) => void,
  retries = RETRIES,
  opts?: { budget?: CallBudget; breaker?: HostCircuitBreaker; parallel?: number },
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
        ...job.unrun(opts.budget.refusal),
        repeatsOnRetry: true,
        isOutage: true,
      }
    const started = Date.now()
    try {
      const res = { ...(await job.go()), durationMs: Date.now() - started }
      opts?.budget?.spend(res.costUsd)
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
    Array.from({ length: opts?.parallel ?? PARALLEL }, async () => {
      while (next < jobs.length && stopped === null) {
        const job = jobs[next++]
        if (!job) break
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

type Verdict = 'pass' | 'fail' | 'not run'

/**
 * Prints each case's result and returns the run's verdict: 'fail' when a graded case failed or cannot pass even if
 * every missing run succeeded, else 'not run' when a case had a run that could not be graded, else 'pass'.
 */
export function report<C extends { name: string; min?: Partial<Record<string, number>> }>(
  agents: string[],
  cases: C[],
  results: Run[],
  /** The runs each case needs graded. Top-up runs from `--with` count for cases that had ungraded runs. */
  runs: number,
  min: number,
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
      const isPass = passed / graded.length >= (c.min?.[agent] ?? min)
      if (!isPass) isFailing = true
      const ungraded = unrun.length > 0 ? `, ${unrun.length} more could not be graded` : ''
      console.log(
        `${isPass ? '  ok' : '  x '} ${agent} ${c.name}: ${passed} of ${graded.length}${ungraded} (${models})${note}`,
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
 * Prints why the run stopped and where its results are, and exits:
 * 0 passed, 1 a case failed, 2 a case could not be graded, 3 the run stopped.
 */
export function finish(about: Provenance, path: string, stopped: string | null, verdict: Verdict): never {
  if (stopped !== null) console.log(`Stopped: ${stopped}`)
  console.log(`Results: ${path}${about.isDirty ? ' (the tree had uncommitted changes)' : ''}`)
  process.exit(verdictExitCode(stopped, verdict))
}
