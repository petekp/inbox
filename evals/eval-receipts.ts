import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import type { CliSnapshot } from './eval-cli-check'
import { redactSecrets, redactValue } from './eval-redact'

/** The repo: `scripts/eval.sh` names it, since the runners run as bundles in a temporary folder. */
const ROOT = process.env.INBOX_EVAL_ROOT ?? process.cwd()

function git(args: string[]): string {
  return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: Infinity }).trim()
}

function version(cli: string): string | null {
  try {
    return execFileSync(cli, ['--version'], { encoding: 'utf8', timeout: 30_000 }).trim()
  } catch {
    return null
  }
}

export type Provenance = {
  runId: string
  commit: string
  isDirty: boolean
  /** `git diff HEAD` and the untracked files, when the tree had changes. */
  changes: string | null
  date: string
  suite: string
  args: string[]
  clis: Record<string, string | null>
  /**
   * A SHA-256 of each text the models read, the cases, the models asked for, and the code that grades the answers, so
   * two runs can be compared without the commit.
   */
  texts: Record<string, string>
  /** Per-case input hashes, excluding grading-only fields (`checks`/`min`/`about`). */
  caseInputs?: Record<string, string>
  /** SHA-256 of the running runner bundle, when available. */
  bundleSha?: string
  /** Binary paths and SHA-256 hashes of resolved CLIs at pass start. */
  cliHashes?: Record<string, CliSnapshot>
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * Call it before any model call, so it describes the tree the run started from. `clis` names each CLI's program, or a
 * function that asks its version where running the program with `--version` would load more than the CLI.
 */
export function provenance(
  suite: string,
  clis: Record<string, string | (() => string | null)>,
  texts: Record<string, string>,
  extra?: { caseInputs?: Record<string, string>; bundleSha?: string; cliHashes?: Record<string, CliSnapshot> },
): Provenance {
  const status = git(['status', '--porcelain'])
  const untracked = status
    .split('\n')
    .filter(l => l.startsWith('?? '))
    .map(l => l.slice(3))

  return {
    runId: randomUUID(),
    commit: git(['rev-parse', 'HEAD']),
    isDirty: status !== '',
    changes:
      status === '' ? null : redactSecrets(`${git(['diff', 'HEAD'])}\n\nUntracked: ${untracked.join(', ') || 'none'}`),
    date: new Date().toISOString(),
    suite,
    args: process.argv.slice(2),
    clis: Object.fromEntries(
      Object.entries(clis).map(([name, cli]) => [name, typeof cli === 'string' ? version(cli) : cli()]),
    ),
    texts: Object.fromEntries(Object.entries(texts).map(([name, text]) => [name, sha256(text)])),
    ...(extra?.caseInputs ? { caseInputs: extra.caseInputs } : {}),
    ...(extra?.bundleSha ? { bundleSha: extra.bundleSha } : {}),
    ...(extra?.cliHashes ? { cliHashes: extra.cliHashes } : {}),
  }
}

/** The variable that picks each CLI's program, for a rerun on the version an earlier results file ran. */
const CLI_PINS: Record<string, string> = { claude: 'CLAUDE_CLI_PATH', codex: 'CODEX_CLI_PATH', agy: 'AGY_CLI_PATH' }

/**
 * The runs of earlier results files, deduplicated by path, narrowed to **ungraded top-ups only** (red-case pooling is
 * refused: use `--compare` to evaluate changes). Compares only the selected agents' CLIs and text keys when `agents`
 * is given. When `topUp` is supplied, refuses any selected `(agent, case)` that already reached `topUp.runs` graded
 * runs or already conclusively failed (cannot meet its pass bar even if every missing run passed), and returns only
 * graded runs from the earlier files so fresh runs top up the missing count.
 */
export function earlierRuns<R extends { agent: string; name: string; error: string | null; failed: string[] }>(
  paths: string | undefined,
  about: Provenance,
  out: string,
  agents?: string[],
  topUp?: { runs: number; min: number; cases: readonly { name: string; min?: Partial<Record<string, number>> }[] },
): R[] {
  if (!paths) return []
  const uniquePaths = [
    ...new Set(
      paths
        .split(',')
        .map(p => p.trim())
        .filter(Boolean)
        .map(p => resolve(p)),
    ),
  ]
  const outAbs = resolve(out)
  const agentKeys = agents ? Object.keys(about.clis).filter(k => agents.includes(k)) : Object.keys(about.clis)
  const textKeys = agents
    ? Object.keys(about.texts).filter(k => {
        const suffix = k.split(' ').at(-1)
        return suffix && ['claude', 'codex', 'omp', 'agy'].includes(suffix) ? agents.includes(suffix) : true
      })
    : Object.keys(about.texts)

  const loaded = uniquePaths.flatMap(path => {
    if (path === outAbs) throw new Error(`--with ${path} is also this run's --out, which would replace it`)
    const earlier: Provenance & { results: R[] } = JSON.parse(readFileSync(path, 'utf8'))
    const changedClis = agentKeys.filter(k => earlier.clis?.[k] !== about.clis[k])
    const changed = [
      ...textKeys.filter(k => earlier.texts?.[k] !== about.texts[k]),
      ...changedClis.map(
        k => `the ${k} CLI (${earlier.clis?.[k] ?? 'unknown'} there, ${about.clis[k] ?? 'unknown'} now)`,
      ),
    ]
    const pins = changedClis.flatMap(k => (CLI_PINS[k] ? [CLI_PINS[k]] : []))
    const pinHint =
      pins.length === 0
        ? ''
        : pins.length === 1
          ? `. To rerun on the earlier version, point ${pins[0]} at its program`
          : `. To rerun on the earlier versions, point ${pins.join(' and ')} at their programs`
    if (earlier.suite !== about.suite || changed.length > 0)
      throw new Error(
        `--with ${path} tested other text: ${earlier.suite === about.suite ? `${changed.join(', ')}${pinHint}` : 'another suite'}`,
      )

    return earlier.results
  })

  const graded = loaded.filter(r => r.error === null)
  if (!topUp) return graded
  const selectedAgents = agents ?? [...new Set(loaded.map(r => r.agent))]
  for (const agent of selectedAgents) {
    for (const c of topUp.cases) {
      const mine = graded.filter(r => r.agent === agent && r.name === c.name)
      if (mine.length >= topUp.runs) {
        throw new Error(
          `--with is for ungraded top-ups only: ${agent} ${c.name} already has ${mine.length} of ${topUp.runs} graded runs. Use --compare to test changes.`,
        )
      }
      const passed = mine.filter(r => r.failed.length === 0).length
      const threshold = c.min?.[agent] ?? topUp.min
      const bestPossible = (passed + (topUp.runs - mine.length)) / topUp.runs
      if (mine.length > 0 && bestPossible < threshold) {
        throw new Error(
          `--with is for ungraded top-ups only: ${agent} ${c.name} already conclusively failed (${passed} of ${mine.length} passed, cannot reach ${threshold}). Use --compare to test changes.`,
        )
      }
    }
  }
  return graded
}

/** Where a run's results go: `--out`, or a new file in `evals/results/`, which Git ignores. */
export function resultsPath(out: string | undefined, about: Provenance): string {
  const shortId = about.runId.slice(0, 8)
  return out ?? join(ROOT, 'evals', 'results', `${about.suite}-${about.date.replaceAll(':', '-')}-${shortId}.json`)
}

/** Writes the receipt atomically via temp file + rename, redacting any known secret shapes first. */
export function writeResults(path: string, about: Provenance, results: unknown[], stopped: string | null = null) {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  writeFileSync(temp, JSON.stringify(redactValue({ ...about, stopped, results }), null, 1))
  renameSync(temp, path)
}
