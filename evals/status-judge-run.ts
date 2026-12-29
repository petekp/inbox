import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { claude } from './claude-model'
import { CallBudget, formatDryRun, HostCircuitBreaker, parseMaxCalls, parseMaxCost } from './eval-budget'
import { bundleSha256, snapshotClis } from './eval-cli-check'
import { provenance, resultsPath, sha256, writeResults } from './eval-receipts'
import { runJobs, runCount } from './harness'
import type { Job, Run } from './harness'
import { selectAgents } from './model-agents'
import { claudeCallRecord, requestShapes } from './request-shape'
import { selectNamed } from './selection'
import { judgeInputText, judgePrompt } from './status-judge'
import type { JudgeInput, SavedJudgeInput } from './status-judge'
import { createJudge } from './status-judge-call'
import type { JudgeRecord } from './status-judge-call'
import { isPageJudged, pageMistakes, pageScoreLines, pageSetProblems } from './status-judge-pages'
import type { JudgePageSet, PageMistake } from './status-judge-pages'
import { changedVerdicts, isFullyJudged, isJudged, judgeLines, retriedJudgment } from './status-judge-report'
import { judgeSystemText, readJudgePages } from './status-judge-text'
import { REPLAYS } from './status-replays'
import type { ReplayRun, StepRecord } from './status-report'
import type { StatusOptions } from './status-selection'

const JUDGE_MODEL = 'opus'
const JUDGE_EFFORT = 'high'
/** What a results file records of the judge's model, and what its request is checked with. */
export const JUDGE_REQUEST = { model: JUDGE_MODEL, effort: JUDGE_EFFORT }

/** The most calls judging `pages` pages may take, with room for calls that failed and were tried again. */
export const judgeCallsMax = (pages: number) => Math.max(Math.ceil(pages * 1.25), pages + 10)

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type ToJudge = { agent: string; name: string; run: number; input: JudgeInput }
type Judged<P> = Run & { page: P; judge: JudgeRecord | null }

/** Judges each page once, and calls `onJudged` as each one lands. A page whose call failed comes back with its error. */
async function judgeAll<P extends ToJudge>(
  pages: P[],
  system: string,
  budget: CallBudget,
  onJudged: (done: Judged<P>[]) => void,
): Promise<{ done: Judged<P>[]; stopped: string | null }> {
  const ask = ({ page, ...rest }: JudgeInput) =>
    claude(judgePrompt({ page, ...rest }), system, JUDGE_MODEL, JUDGE_EFFORT)
  const judge = createJudge({ ask, breaker: new HostCircuitBreaker(), budget, wait })
  const jobs = pages.map((page): Job<Judged<P>> => {
    const { agent, name, run } = page
    const base = { agent, name, run, model: null, requested: JUDGE_MODEL, failed: [], attempts: 1, earlier: [] }
    return {
      go: async () => {
        const record = await judge(page.input)
        return { ...base, model: record.model, durationMs: 0, error: record.error, page, judge: record }
      },
      unrun: error => ({ ...base, durationMs: 0, error, page, judge: null }),
    }
  })
  const { results, stopped } = await runJobs(jobs, onJudged, 0)

  return { done: results, stopped }
}

type SavedPage = ToJudge & { step: number; label: string; before: JudgeRecord | undefined }
/** One page's judgment, as a results file keeps it. */
type PageJudgment = { agent: string; name: string; run: number; page: { step: number }; judge: JudgeRecord | null }

/** The page and facts `step` saved for the judge, or null at a step that is no checkpoint. */
function savedInput(step: StepRecord): JudgeInput | null {
  if (!step.judgeInput) return null
  const { sha256: saved, ...rest }: SavedJudgeInput = step.judgeInput
  const input = { page: step.page, ...rest }
  if (sha256(judgeInputText(input)) !== saved)
    throw new Error(`the page or facts saved at "${step.label}" changed after the run`)

  return input
}

const savedPages = (runs: ReplayRun[]): SavedPage[] =>
  runs.flatMap(r =>
    r.steps.flatMap((s, step) => {
      const input = savedInput(s)
      return input ? [{ agent: r.agent, name: r.name, run: r.run, step, label: s.label, before: s.judge, input }] : []
    }),
  )

/** The runs with each page's new judgment in place of the one it had. On a retry, a check it could not read keeps its old one. */
const withJudgments = (runs: ReplayRun[], done: PageJudgment[], isRetry: boolean): ReplayRun[] =>
  runs.map(run => ({
    ...run,
    steps: run.steps.map((s, i) => {
      const mine = done.find(
        d => d.agent === run.agent && d.name === run.name && d.run === run.run && d.page.step === i,
      )
      if (!mine?.judge) return s
      return { ...s, judge: isRetry ? retriedJudgment(s.judge, mine.judge) : mine.judge }
    }),
  }))

/** Judges every saved page of `runs` and hands back the runs with their judgments, as each one lands and at the end. */
export async function judgeRuns<R extends ReplayRun>(
  runs: R[],
  root: string,
  budget: CallBudget,
  onJudged: (runs: R[]) => void,
): Promise<{ runs: R[]; costUsd: number; unjudged: number; stopped: string | null }> {
  const pages = savedPages(runs)
  const merge = (done: Judged<SavedPage>[]): R[] => {
    const judged = withJudgments(runs, done, false)
    return runs.map((run, i) => ({ ...run, steps: judged[i]?.steps ?? run.steps }))
  }
  const { done, stopped } = await judgeAll(pages, judgeSystemText(root), budget, so => onJudged(merge(so)))

  return { runs: merge(done), ...totals(pages, done, isWholePageJudged), stopped }
}

const isWholePageJudged = (d: Judged<ToJudge>) => isFullyJudged(d.judge ?? undefined)

function totals<P extends ToJudge>(pages: P[], done: Judged<P>[], isDone: (d: Judged<P>) => boolean) {
  return {
    costUsd: done.reduce((n, d) => n + (d.judge?.costUsd ?? 0), 0),
    unjudged: pages.length - done.filter(isDone).length,
  }
}

const exitCode = (stopped: string | null, unjudged: number) => (stopped !== null ? 3 : unjudged > 0 ? 2 : 0)

type OwnReceipt = { path: string; about: ReturnType<typeof provenance>; budget: CallBudget }

/** Opens a results file for a run that calls only the judge, or null for a dry run, after it prints the plan. */
async function openReceipt(
  options: StatusOptions,
  pages: number,
  system: string,
  read: Record<string, string>,
  extra: object = {},
): Promise<OwnReceipt | null> {
  const maxCalls = options['max-calls'] === undefined ? judgeCallsMax(pages) : parseMaxCalls(options['max-calls'])
  const maxCostUsd = parseMaxCost(options['max-cost'])
  if (options['dry-run']) {
    const plan = { suite: 'status-judge', agents: ['judge'], cases: pages, plannedCalls: pages, maxCalls, maxCostUsd }
    console.log(formatDryRun(plan))
    return null
  }
  const cliHashes = snapshotClis({ claude: 'claude' })
  const claudeCall = claudeCallRecord(await requestShapes(JUDGE_REQUEST), false)
  const runner = process.argv[1] ?? ''
  const texts = { judge: system, ...read, models: JSON.stringify(JUDGE_REQUEST), runner: readFileSync(runner, 'utf8') }
  const about = {
    ...provenance('status-judge', { claude: 'claude' }, texts, { bundleSha: bundleSha256(runner), cliHashes }),
    claudeCall,
    ...extra,
  }

  return { path: resultsPath(options.out, about), about, budget: new CallBudget(maxCalls, maxCostUsd) }
}

/** What stops a saved run from being read against today's replays: one that is gone, or whose steps changed. */
function changedReplays(runs: ReplayRun[]): string[] {
  const changed = runs.flatMap(r => {
    const replay = REPLAYS.find(x => x.name === r.name)
    if (!replay) return [`${r.name} is no longer a replay`]
    const isSame = r.steps.every((s, i) => replay.steps[i]?.label === s.label)
    return isSame ? [] : [`${r.name} has other steps now`]
  })

  return [...new Set(changed)]
}

/** The run a judge's results file judged, and whether it judged only the pages that had no verdict. */
type JudgedSource = { path: string; runId: string | null; isRetry: boolean }
type SavedReceipt = { runId?: string } & (
  { suite: 'status'; results: ReplayRun[] } | { suite: 'status-judge'; source: JudgedSource; results: PageJudgment[] }
)
type SavedRuns = { runs: ReplayRun[]; runId: string | null; files: { path: string; text: string }[] }

/** The runs a results file holds. A judge's results file gives the runs it judged, with its judgments in place. */
function readSavedRuns(path: string): SavedRuns {
  const text = readFileSync(path, 'utf8')
  const receipt: SavedReceipt = JSON.parse(text)
  const runId = receipt.runId ?? null
  const file = { path, text }
  if (receipt.suite === 'status' && Array.isArray(receipt.results))
    return { runs: receipt.results, runId, files: [file] }
  if (receipt.suite !== 'status-judge' || !receipt.source || !Array.isArray(receipt.results))
    throw new Error(`${path} is not the results file of a Status replay run, or of judging one`)
  const from = readSavedRuns(receipt.source.path)
  if (from.runId !== receipt.source.runId)
    throw new Error(`${path} judged another run than the one now in ${receipt.source.path}`)

  return {
    runs: withJudgments(from.runs, receipt.results, receipt.source.isRetry),
    runId,
    files: [file, ...from.files],
  }
}

/** Whether two paths name one file on disk, by a link or by a name in other letter case. */
function isSameFile(a: string, b: string): boolean {
  const [first, second] = [a, b].map(path => statSync(path, { throwIfNoEntry: false }))

  return first !== undefined && second !== undefined && first.dev === second.dev && first.ino === second.ino
}

/** Stops a run whose `--out` is one of the files it reads, which its results would replace. */
function refuseReplacing(out: string | undefined, read: string[]) {
  const replaced = out === undefined ? undefined : read.find(path => isSameFile(path, out))
  if (replaced !== undefined) throw new Error(`--out ${out} is ${replaced}, which this run reads, and would replace it`)
}

/** Judges the pages a replay run saved, without running its sessions again. Each file it reads is left as it was. */
export async function judgeSaved(source: string, options: StatusOptions, root: string): Promise<number> {
  const read = readSavedRuns(source)
  refuseReplacing(
    options.out,
    read.files.map(f => f.path),
  )
  const agents = options.agent === undefined ? null : selectAgents(options.agent)
  const replays = selectNamed(REPLAYS, options.replay, 'replay')
  const ofAgents = read.runs.filter(r => agents === null || agents.some(a => a === r.agent))
  const runs = options.replay === undefined ? ofAgents : ofAgents.filter(r => replays.some(x => x.name === r.name))
  const changed = changedReplays(runs)
  if (changed.length > 0) throw new Error(`${source}: ${changed.join('; ')}. Name the replays to judge with --replay.`)
  const saved = savedPages(runs)
  if (saved.length === 0)
    throw new Error(`${source} has no saved page to judge. A run saves them since the judge became a step of its own.`)
  const pages = options.unjudged ? saved.filter(p => !isFullyJudged(p.before)) : saved
  const system = judgeSystemText(root)
  const own = await openReceipt(
    options,
    pages.length,
    system,
    { 'judged receipt': read.files.map(f => f.text).join('\n') },
    { source: { path: resolve(source), runId: read.runId, isRetry: options.unjudged === true } satisfies JudgedSource },
  )
  if (own === null) return 0
  const { done, stopped } = await judgeAll(pages, system, own.budget, so => writeResults(own.path, own.about, so))
  writeResults(own.path, own.about, done, stopped)
  const isRetry = options.unjudged === true
  const settled = done.map(d => (isRetry && d.judge ? { ...d, judge: retriedJudgment(d.page.before, d.judge) } : d))
  const judged = withJudgments(runs, settled, false)
  const cases = replays.map(replay => ({ replay, runs: judged.filter(r => r.name === replay.name) }))
  for (const line of judgeLines(cases, selectAgents('all'))) console.log(line)
  for (const d of settled)
    for (const change of d.judge ? changedVerdicts(d.page.before, d.judge) : [])
      console.log(`changed: ${d.agent} ${d.name} run ${d.run} "${d.page.label}" ${change}`)
  const { costUsd } = totals(pages, done, isWholePageJudged)
  const { unjudged } = totals(pages, settled, isWholePageJudged)
  console.log(`Judge calls cost ${costUsd.toFixed(2)} US dollars.`)
  if (stopped !== null) console.log(`Stopped: ${stopped}`)
  console.log(`Results: ${own.path}`)

  return exitCode(stopped, unjudged)
}

/** Checks the judge on hand-written pages, and reports each check's hits and misses. A wrong verdict fails nothing. */
export async function judgeHandWritten(folder: string, options: StatusOptions, root: string): Promise<number> {
  const chosen = options['judge-set'] === undefined ? [1, 2] : [Number(options['judge-set'])]
  if (!chosen.every((n): n is JudgePageSet['set'] => n === 1 || n === 2))
    throw new Error(`Unknown --judge-set ${options['judge-set']}. Use 1 or 2.`)
  const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' }).map(name => join(folder, name))
  refuseReplacing(options.out, paths)
  const sets = readJudgePages(folder, chosen)
  const problems = sets.flatMap(pageSetProblems)
  if (problems.length > 0) throw new Error(`The judge's pages: ${problems.join('; ')}`)
  const all = sets.flatMap(s => s.pages.map(p => ({ ...p, name: p.id })))
  const runs = options.runs === undefined ? 1 : runCount(options.runs)
  const pages = selectNamed(all, options.case, 'case').flatMap(p =>
    Array.from({ length: runs }, (_, run) => ({ agent: 'judge', name: p.id, run, input: p, hand: p })),
  )
  const system = judgeSystemText(root)
  const own = await openReceipt(options, pages.length, system, { 'judge pages': JSON.stringify(sets) })
  if (own === null) return 0
  type Result = Judged<(typeof pages)[number]>
  const graded = (done: Result[]) =>
    done.map(({ page, ...d }): Omit<Result, 'page'> & { mistakes: PageMistake[] } => ({
      ...d,
      mistakes: d.judge && isJudged(d.judge) ? pageMistakes(page.hand, d.judge) : [],
    }))
  const { done, stopped } = await judgeAll(pages, system, own.budget, so =>
    writeResults(own.path, own.about, graded(so)),
  )
  writeResults(own.path, own.about, graded(done), stopped)
  for (const line of pageScoreLines(done.map(d => ({ page: d.page.hand, run: d.run, judge: d.judge, error: d.error }))))
    console.log(line)
  const { costUsd, unjudged } = totals(pages, done, d => isPageJudged(d.page.hand, d.judge))
  console.log(`Judge calls cost ${costUsd.toFixed(2)} US dollars.`)
  if (stopped !== null) console.log(`Stopped: ${stopped}`)
  console.log(`Results: ${own.path}`)

  return exitCode(stopped, unjudged)
}
