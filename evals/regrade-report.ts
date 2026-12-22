/**
 * Pure, `node:`-free completeness checking, expected-run reconstruction, text-hash checking, flip classification,
 * caveat reporting, and exit-code logic shared by all three offline regraders.
 */

export type RegradeMode = 'exact' | 'migrate'
export type RegradeSuite = 'model' | 'agent' | 'status'
type FlipKind = 'pass->fail' | 'fail->pass' | 'changed' | 'unchanged-pass' | 'unchanged-fail' | 'not-regradable'
type ExpectedRun = { agent: string; name: string; run: number }
type RegradeCaveats = { dirtyRuns: number; unverifiedPrompts: number; unverifiedInputs: number }

export const emptyCaveats = (): RegradeCaveats => ({ dirtyRuns: 0, unverifiedPrompts: 0, unverifiedInputs: 0 })

export type RegradeEntry = {
  agent: string
  name: string
  run: number
  status: FlipKind
  reason?: string
  beforeFailed?: string[]
  afterFailed?: string[]
  diffs?: string[]
  incomplete?: boolean
}

type FlipReport = {
  lines: string[]
  summary: Record<FlipKind, number>
  flips: number
  graded: number
  incomplete: number
}

export type RegradeResult =
  | { stopped: string; entries: []; caveats: RegradeCaveats; report: null; exitCode: 3 }
  | {
      stopped: null
      entries: RegradeEntry[]
      caveats: RegradeCaveats
      report: FlipReport
      exitCode: 0 | 1 | 2 | 4
    }

export const stoppedResult = (stopped: string): Extract<RegradeResult, { stopped: string }> => ({
  stopped,
  entries: [],
  caveats: emptyCaveats(),
  report: null,
  exitCode: 3,
})

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i])

/** Scopes duplicate-run detection to one receipt (`runId` when present, else content hash for legacy receipts). */
export const receiptScope = (receipt: { runId?: string }, hash: (s: string) => string): string =>
  typeof receipt.runId === 'string' && receipt.runId !== '' ? receipt.runId : hash(JSON.stringify(receipt))

/** Returns the first mismatched or (in `exact` mode) missing text key, plus whether any key was unverified. */
export function checkTextHashes(
  saved: Record<string, string> | undefined,
  expected: readonly [string, string][],
  mode: RegradeMode,
): { mismatch: string | null; hasMissing: boolean } {
  let hasMissing = false
  for (const [k, want] of expected) {
    const got = saved?.[k]
    if (got === undefined) {
      hasMissing = true
      if (mode === 'exact') return { mismatch: k, hasMissing }
    } else if (got !== want) return { mismatch: k, hasMissing }
  }
  return { mismatch: null, hasMissing }
}

/** Classifies one run's before/after verdict, catching changed failure lists or step/rule metadata diffs. */
export function classifyFlip(
  beforeFailed: readonly string[],
  afterFailed: readonly string[],
  extraDiffs: readonly string[] = [],
): Exclude<FlipKind, 'not-regradable'> {
  const beforePassed = beforeFailed.length === 0
  const afterPassed = afterFailed.length === 0
  if (beforePassed && !afterPassed) return 'pass->fail'
  if (!beforePassed && afterPassed) return 'fail->pass'
  if (extraDiffs.length > 0 || !sameList(beforeFailed, afterFailed)) return 'changed'
  return afterPassed ? 'unchanged-pass' : 'unchanged-fail'
}

function readCaseArgs(args: string[], defaultRuns: number): { agent: string; runs: number; caseFilter?: string[] } {
  let agent = 'both'
  let runsRaw = String(defaultRuns)
  const cases: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === undefined) continue
    const eq = a.indexOf('=')
    const flag = eq === -1 ? a : a.slice(0, eq)
    const take = () => (eq === -1 ? args[++i] : a.slice(eq + 1))
    if (flag === '--agent') agent = take() ?? agent
    else if (flag === '--runs') runsRaw = take() ?? runsRaw
    else if (flag === '--case') {
      const v = take()
      if (v) cases.push(v)
    }
  }
  const runs = Number(runsRaw)
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a whole number, got ${runsRaw}`)
  return { agent, runs, caseFilter: cases.length ? cases : undefined }
}

/** Reconstructs expected `(agent, name, run)` triples, preferring `caseInputs` when present. */
export function expectedCaseRuns<C extends { name: string; agents?: readonly string[] }>(opts: {
  suite: 'model' | 'agent'
  mode: RegradeMode
  args: string[] | undefined
  defaultRuns: number
  selectAgents: (opt: string) => readonly string[]
  cases: C[]
  caseInputs?: Record<string, string>
  results: readonly { agent?: unknown; name?: unknown }[]
}): ExpectedRun[] {
  if (!Array.isArray(opts.args)) throw new Error(`${opts.suite} receipt is missing args`)
  const { agent: agentOpt, runs, caseFilter } = readCaseArgs(opts.args, opts.defaultRuns)
  const expand = (agent: string, name: string) => Array.from({ length: runs }, (_, run) => ({ agent, name, run }))
  if (opts.caseInputs) {
    return Object.keys(opts.caseInputs).flatMap(k => {
      const sp = k.indexOf(' ')
      if (sp <= 0 || sp === k.length - 1) throw new Error(`malformed caseInputs key "${k}"`)
      return expand(k.slice(0, sp), k.slice(sp + 1))
    })
  }
  const agents = opts.selectAgents(agentOpt)
  const byName = new Map(opts.cases.map(c => [c.name, c]))
  let names: string[]
  if (!caseFilter && opts.mode === 'migrate' && opts.results.length > 0) {
    names = [...new Set(opts.results.map(r => r.name).filter((n): n is string => typeof n === 'string'))]
  } else if (caseFilter) {
    const wanted = [...new Set(caseFilter.flatMap(v => v.split(',')).filter(Boolean))]
    const missing = wanted.filter(n => !byName.has(n))
    if (missing.length) throw new Error(`Unknown case: ${missing.join(', ')}`)
    names = wanted
  } else {
    names = opts.cases.map(c => c.name)
  }
  return agents.flatMap(agent =>
    names.filter(name => byName.get(name)?.agents?.includes(agent) ?? true).flatMap(name => expand(agent, name)),
  )
}

/** Shared completeness check: rejects malformed/duplicate runs per receipt scope and flags unexpected runs. */
export function matchExpectedRuns<T extends { agent?: unknown; name?: unknown; run?: unknown }>(
  expected: ExpectedRun[],
  results: T[],
  seenGlobal: Set<string>,
  scope = '',
): { expected: ExpectedRun; saved: T | null; unexpected?: true }[] {
  if (expected.length === 0) throw new Error('receipt args select 0 expected runs')
  const byId = new Map<string, T>()
  for (const r of results) {
    if (typeof r.agent !== 'string' || typeof r.name !== 'string' || !Number.isInteger(r.run))
      throw new Error(`saved run is missing valid agent/name/run: ${JSON.stringify(r).slice(0, 120)}`)
    const id = JSON.stringify([r.agent, r.name, r.run])
    const scopedId = JSON.stringify([scope, r.agent, r.name, r.run])
    if (seenGlobal.has(scopedId)) throw new Error(`duplicate recorded run ${id}`)
    seenGlobal.add(scopedId)
    byId.set(id, r)
  }
  const matched: { expected: ExpectedRun; saved: T | null; unexpected?: true }[] = expected.map(exp => {
    const id = JSON.stringify([exp.agent, exp.name, exp.run])
    const saved = byId.get(id) ?? null
    byId.delete(id)
    return { expected: exp, saved }
  })
  for (const r of byId.values())
    matched.push({
      expected: { agent: r.agent as string, name: r.name as string, run: r.run as number },
      saved: r,
      unexpected: true,
    })
  return matched
}

export function formatFlipReport(
  suite: RegradeSuite,
  mode: RegradeMode,
  entries: RegradeEntry[],
  caveats?: RegradeCaveats,
): FlipReport {
  const summary: Record<FlipKind, number> = {
    'pass->fail': 0,
    'fail->pass': 0,
    changed: 0,
    'unchanged-pass': 0,
    'unchanged-fail': 0,
    'not-regradable': 0,
  }
  let incomplete = 0
  for (const e of entries) {
    summary[e.status]++
    if (e.incomplete) incomplete++
  }
  const flips = summary['pass->fail'] + summary['fail->pass'] + summary.changed
  const unchanged = summary['unchanged-pass'] + summary['unchanged-fail']
  const graded = entries.length - summary['not-regradable']
  const lines = [
    `Flip report (${suite}, ${mode}): ${summary['pass->fail']} pass->fail, ${summary['fail->pass']} fail->pass, ${summary.changed} changed, ${unchanged} unchanged (${summary['unchanged-pass']} pass, ${summary['unchanged-fail']} fail), ${summary['not-regradable']} not-regradable${incomplete > 0 ? `, ${incomplete} incomplete` : ''}`,
  ]
  if (mode === 'migrate' && caveats) {
    const parts = [
      caveats.dirtyRuns > 0 ? `${caveats.dirtyRuns} dirty` : '',
      caveats.unverifiedPrompts > 0 ? `${caveats.unverifiedPrompts} unverified prompts` : '',
      caveats.unverifiedInputs > 0 ? `${caveats.unverifiedInputs} unverified inputs` : '',
    ].filter(Boolean)
    if (parts.length > 0) lines.push(`Caveats (migrate): ${parts.join(', ')}`)
  }
  for (const e of entries) {
    const tag = `${e.agent} ${e.name} #${e.run}`
    const diff = e.diffs?.length ? e.diffs.join('; ') : ''
    const after = diff || (e.afterFailed?.join('; ') ?? '')
    const before = diff || (e.beforeFailed?.join('; ') ?? '')
    if (e.status === 'pass->fail') lines.push(`  pass->fail     ${tag}${after ? `: ${after}` : ''}`)
    else if (e.status === 'fail->pass') lines.push(`  fail->pass     ${tag}${before ? ` (was: ${before})` : ''}`)
    else if (e.status === 'changed')
      lines.push(
        `  changed        ${tag}: ${diff || `was [${(e.beforeFailed ?? []).join('; ')}] -> now [${(e.afterFailed ?? []).join('; ')}]`}`,
      )
    else if (e.status === 'not-regradable') lines.push(`  not-regradable ${tag}: ${e.reason ?? 'unknown reason'}`)
  }
  return { lines, summary, flips, graded, incomplete }
}

/** Shared exit precedence: 3 stopped > 2 zero graded or not-regradable > 4 exact flips > 1 failed > 2 incomplete > 0. */
export function regradeExitCode(s: {
  stopped: string | null
  mode: RegradeMode
  graded: number
  notRegradable: number
  incomplete: number
  flips: number
  failed: boolean
}): 0 | 1 | 2 | 3 | 4 {
  if (s.stopped !== null) return 3
  if (s.graded === 0 || s.notRegradable > 0) return 2
  if (s.mode === 'exact' && s.flips > 0) return 4
  if (s.failed) return 1
  return s.incomplete > 0 ? 2 : 0
}

/** Builds the flip report once and computes its exit code. */
export function finishRegrade(
  suite: RegradeSuite,
  mode: RegradeMode,
  entries: RegradeEntry[],
  caveats: RegradeCaveats,
  failed: boolean,
): Extract<RegradeResult, { stopped: null }> {
  const report = formatFlipReport(suite, mode, entries, caveats)
  const exitCode = regradeExitCode({
    stopped: null,
    mode,
    graded: report.graded,
    notRegradable: report.summary['not-regradable'],
    incomplete: report.incomplete,
    flips: report.flips,
    failed,
  })
  if (exitCode === 3) throw new Error('finishRegrade called with stopped exit code')
  return { stopped: null, entries, caveats, report, exitCode }
}
