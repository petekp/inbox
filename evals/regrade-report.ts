/**
 * Pure, `node:`-free completeness checking, flip classification, caveat reporting, and exit-code logic shared across
 * all three offline regraders (`regrade-model.ts`, `regrade-agent.ts`, `regrade-status.ts`).
 */
export type RegradeMode = 'exact' | 'migrate'
export type RegradeSuite = 'model' | 'agent' | 'status'
type FlipKind = 'pass->fail' | 'fail->pass' | 'changed' | 'unchanged-pass' | 'unchanged-fail' | 'not-regradable'

export type ExpectedRun = { agent: string; name: string; run: number }

export type RegradeCaveats = {
  dirtyRuns: number
  unverifiedPrompts: number
  unverifiedInputs: number
}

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

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i])

/**
 * Classifies one run's before/after verdict. `changed` captures a changed failure list or step/rule change (including
 * `fresh` or `isOpportunity`) even when whole-run pass/fail stayed the same.
 */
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

/**
 * Shared completeness check for all three suites. Verifies every result has a valid `(agent, name, run)` identity,
 * rejects duplicate ids across receipts (including the same file passed twice) and unexpected runs, and aligns each
 * expected run from `receipt.args` to its saved record (or `null` when missing).
 */
export function matchExpectedRuns<T extends { agent?: unknown; name?: unknown; run?: unknown }>(
  expected: ExpectedRun[],
  results: T[],
  seenGlobal: Set<string>,
): { expected: ExpectedRun; saved: T | null }[] {
  if (expected.length === 0) throw new Error('receipt args select 0 expected runs')
  const byId = new Map<string, T>()
  for (const r of results) {
    if (
      typeof r.agent !== 'string' ||
      typeof r.name !== 'string' ||
      typeof r.run !== 'number' ||
      !Number.isInteger(r.run)
    )
      throw new Error(`saved run is missing valid agent/name/run: ${JSON.stringify(r).slice(0, 120)}`)
    const id = JSON.stringify([r.agent, r.name, r.run])
    if (seenGlobal.has(id)) throw new Error(`duplicate recorded run ${id}`)
    seenGlobal.add(id)
    byId.set(id, r)
  }
  const matched = expected.map(exp => {
    const id = JSON.stringify([exp.agent, exp.name, exp.run])
    const saved = byId.get(id) ?? null
    byId.delete(id)
    return { expected: exp, saved }
  })
  if (byId.size > 0) throw new Error(`unexpected recorded run ${byId.keys().next().value}`)

  return matched
}

export function formatFlipReport(
  suite: RegradeSuite,
  mode: RegradeMode,
  entries: RegradeEntry[],
  caveats?: RegradeCaveats,
): { lines: string[]; summary: Record<FlipKind, number>; flips: number; graded: number; incomplete: number } {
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
  const incompleteNote = incomplete > 0 ? `, ${incomplete} incomplete` : ''
  const lines: string[] = [
    `Flip report (${suite}, ${mode}): ${summary['pass->fail']} pass->fail, ${summary['fail->pass']} fail->pass, ${summary.changed} changed, ${unchanged} unchanged (${summary['unchanged-pass']} pass, ${summary['unchanged-fail']} fail), ${summary['not-regradable']} not-regradable${incompleteNote}`,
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
    if (e.status === 'pass->fail') {
      const detail = e.diffs?.length ? e.diffs.join('; ') : (e.afterFailed?.join('; ') ?? '')
      lines.push(`  pass->fail     ${e.agent} ${e.name} #${e.run}${detail ? `: ${detail}` : ''}`)
    } else if (e.status === 'fail->pass') {
      const detail = e.diffs?.length ? e.diffs.join('; ') : (e.beforeFailed?.join('; ') ?? '')
      lines.push(`  fail->pass     ${e.agent} ${e.name} #${e.run}${detail ? ` (was: ${detail})` : ''}`)
    } else if (e.status === 'changed') {
      const detail = e.diffs?.length
        ? e.diffs.join('; ')
        : `was [${(e.beforeFailed ?? []).join('; ')}] -> now [${(e.afterFailed ?? []).join('; ')}]`
      lines.push(`  changed        ${e.agent} ${e.name} #${e.run}: ${detail}`)
    } else if (e.status === 'not-regradable') {
      lines.push(`  not-regradable ${e.agent} ${e.name} #${e.run}: ${e.reason ?? 'unknown reason'}`)
    }
  }

  return { lines, summary, flips, graded, incomplete }
}

/**
 * Shared regrade exit code precedence:
 * 3 stopped > 2 zero graded or any not-regradable > 4 any flip in exact mode > 1 failed/blocked > 2 incomplete > 0 pass.
 */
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
  if (s.incomplete > 0) return 2

  return 0
}
