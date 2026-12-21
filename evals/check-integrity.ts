import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { realHcProblem, safeJoin, writeScripts } from './agent-path'
import { changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { earlierRuns, provenance, resultsPath, writeResults } from './eval-receipts'

const root = process.argv[2] ?? process.cwd()
const problems: string[] = []
const fail = (msg: string) => problems.push(msg)

const dir = mkdtempSync(join(tmpdir(), 'inbox-eval-integrity-'))
try {
  // 1. safeJoin rejects escapes and accepts safe nested paths.
  for (const bad of ['../x', '/etc/passwd', 'a/../../b', 'a\\b', 'a\0b', '']) {
    let threw = false
    try {
      safeJoin(dir, bad)
    } catch {
      threw = true
    }
    if (!threw) fail(`safeJoin accepted unsafe path: ${JSON.stringify(bad)}`)
  }
  const good = safeJoin(dir, 'nested/file.txt')
  if (!good.startsWith(dir)) fail(`safeJoin returned path outside root: ${good}`)

  // 2. Refusing stubs for hc, gh, glab win in sh -c and zsh -lc without executing hc send.
  const bin = join(dir, 'bin')
  writeScripts({ name: 'check', about: '', prompt: '', checks: [] }, bin)
  for (const tool of ['hc', 'gh', 'glab']) {
    if (!existsSync(join(bin, tool))) fail(`writeScripts omitted refusing stub for ${tool}`)
  }
  const stubProblem = realHcProblem()
  if (stubProblem) fail(`realHcProblem failed: ${stubProblem}`)

  // 3. Atomic writeResults leaves no .tmp file, redacts secrets, and generates unique runId.
  const a1 = provenance('check', {}, { t: 'hello' })
  const a2 = provenance('check', {}, { t: 'hello' })
  if (a1.runId === a2.runId) fail('provenance generated duplicate runId')
  const outDir = join(dir, 'receipts')
  const outPath = join(outDir, 'r.json')
  writeResults(outPath, a1, [{ raw: 'Bearer abcdefghijklmnopqrstuv' }], null)
  const written = JSON.parse(readFileSync(outPath, 'utf8'))
  if (written.runId !== a1.runId) fail('written receipt missing runId')
  if (written.results[0].raw.includes('abcdefghijklmnopqrstuv')) fail('writeResults did not redact secret')
  if (readdirSync(outDir).some(f => f.endsWith('.tmp'))) fail('writeResults left temp file behind')
  if (!resultsPath(undefined, a1).includes(a1.runId.slice(0, 8))) fail('resultsPath omitted runId suffix')

  // 3b. earlierRuns refuses --with when every selected pair already meets neededRuns (no red-case pooling).
  const fullPath = join(outDir, 'full.json')
  writeResults(fullPath, a1, [
    { agent: 'claude', name: 'c1', error: null },
    { agent: 'claude', name: 'c1', error: null },
  ])
  let refusedPool = false
  try {
    earlierRuns(fullPath, a1, join(outDir, 'next.json'), ['claude'], 2)
  } catch (e) {
    refusedPool = String(e).includes('tops up incomplete runs')
  }
  if (!refusedPool) fail('earlierRuns did not refuse complete --with receipt')
  const incompletePath = join(outDir, 'incomplete.json')
  writeResults(incompletePath, a1, [
    { agent: 'claude', name: 'c1', error: null },
    { agent: 'claude', name: 'c1', error: 'timeout' },
  ])
  const topped = earlierRuns(incompletePath, a1, join(outDir, 'next.json'), ['claude'], 2)
  if (topped.length !== 2) fail('earlierRuns rejected incomplete --with receipt')

  // 4. snapshotClis / changedCliSnapshots detects mid-pass binary change.
  const fakeCli = join(dir, 'fake-cli')
  writeFileSync(fakeCli, '#!/bin/sh\necho "1.0.0"\n')
  chmodSync(fakeCli, 0o755)
  const before = snapshotClis({ fake: fakeCli })
  writeFileSync(fakeCli, '#!/bin/sh\necho "1.0.1"\n')
  const after = snapshotClis({ fake: fakeCli })
  if (changedCliSnapshots(before, after).length !== 1) fail('changedCliSnapshots failed to detect modified CLI')

  // 5. --dry-run exits 0 across model, agent, and status suites with no model calls.
  for (const suite of ['model', 'agent', 'status']) {
    try {
      const out = execFileSync(join(root, 'scripts', 'eval.sh'), ['--suite', suite, '--dry-run'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 60_000,
      })
      if (!out.includes(`Dry run: ${suite}`)) fail(`--dry-run ${suite} missing header: ${out.slice(0, 200)}`)
    } catch (e) {
      fail(`--dry-run ${suite} failed: ${String(e)}`)
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
