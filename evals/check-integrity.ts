import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startFakeForge } from './agent-forge'
import { realHcProblem, safeJoin, writeScripts } from './agent-path'
import { agySteps } from './agy-plugin'
import { runIntegritySimulations } from './check-integrity-sims'
import { runRegradeChecks } from './check-regrade'
import { HostCircuitBreaker } from './eval-budget'
import { callsStreamMismatch } from './eval-calls-check'
import { changedCliSnapshots, snapshotClis } from './eval-cli-check'
import { buildSandboxProfile } from './eval-isolation'
import { earlierRuns, provenance, resultsPath, writeResults } from './eval-receipts'
import { report, runJobs } from './harness'
import type { Job, Run } from './harness'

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

  // 3. Atomic writeResults leaves no .tmp file, redacts secrets, generates unique runId, and earlierRuns supports rerun pooling + dedupe.
  const a1 = provenance('check', {}, { t: 'hello' })
  const a2 = provenance('check', {}, { t: 'hello' })
  if (a1.runId === a2.runId) fail('provenance generated duplicate runId')
  const outDir = join(dir, 'receipts')
  const outPath = join(outDir, 'r.json')
  writeResults(outPath, a1, [{ raw: 'Bearer abcdefghijklmnopqrstuv', tok: 'ya29.a0AfB_byCdefghijklmnopqrstuv' }], null)
  const written = JSON.parse(readFileSync(outPath, 'utf8'))
  if (written.runId !== a1.runId) fail('written receipt missing runId')
  if (written.results[0].raw.includes('abcdefghijklmnopqrstuv')) fail('writeResults did not redact Bearer secret')
  if (written.results[0].tok.includes('ya29.')) fail('writeResults did not redact Google token')
  if (readdirSync(outDir).some(f => f.endsWith('.tmp'))) fail('writeResults left temp file behind')
  if (!resultsPath(undefined, a1).includes(a1.runId.slice(0, 8))) fail('resultsPath omitted runId suffix')

  const pooledPath = join(outDir, 'pooled.json')
  writeResults(pooledPath, a1, [
    { agent: 'claude', name: 'c1', error: null },
    { agent: 'claude', name: 'c1', error: null },
  ])
  const pooled = earlierRuns(`${pooledPath},${pooledPath}`, a1, join(outDir, 'next.json'), ['claude'])
  if (pooled.length !== 2) fail(`earlierRuns failed to deduplicate paths (got ${pooled.length})`)
  let refusedDiff = false
  try {
    earlierRuns(pooledPath, provenance('check', {}, { t: 'changed' }), join(outDir, 'next.json'), ['claude'])
  } catch {
    refusedDiff = true
  }
  if (!refusedDiff) fail('earlierRuns accepted receipt with mismatched text hash')

  // 4. snapshotClis / changedCliSnapshots detects mid-pass binary change.
  const fakeCli = join(dir, 'fake-cli')
  writeFileSync(fakeCli, '#!/bin/sh\necho "1.0.0"\n')
  chmodSync(fakeCli, 0o755)
  const before = snapshotClis({ fake: fakeCli })
  writeFileSync(fakeCli, '#!/bin/sh\necho "1.0.1"\n')
  const after = snapshotClis({ fake: fakeCli })
  if (changedCliSnapshots(before, after).length !== 1) fail('changedCliSnapshots failed to detect modified CLI')

  // 5. runJobs opens circuit breaker on thrown auth/quota outages; report treats conclusive bestPossible miss as fail.
  const breaker = new HostCircuitBreaker(3)
  let ranJobs = 0
  const mkJob = (n: number): Job<Run> => ({
    agent: 'codex',
    go: async () => {
      ranJobs++
      throw new Error('429 Too Many Requests: rate limit')
    },
    unrun: error => ({
      agent: 'codex',
      name: 'c1',
      run: n,
      model: null,
      requested: 'm',
      error,
      failed: [],
      attempts: 1,
      earlier: [],
      durationMs: 0,
    }),
  })
  const { results: thrownResults } = await runJobs(
    Array.from({ length: 9 }, (_, i) => mkJob(i)),
    () => {},
    0,
    { breaker },
  )
  if (!breaker.isOpen('codex')) fail('runJobs did not open circuit breaker after 3 thrown outages')
  if (!thrownResults.some(r => r.error?.includes('circuit breaker open')))
    fail('runJobs did not skip later jobs once circuit breaker opened')
  if (ranJobs >= 9) fail(`runJobs ran all ${ranJobs} jobs despite open circuit breaker`)

  const origLog = console.log
  console.log = () => {}
  let verdictFail: string
  let verdictUnrun: string
  try {
    const mkRun = (run: number, failed: string[], error: string | null): Run => ({
      agent: 'claude',
      name: 'c1',
      run,
      model: 'claude-sonnet-4-5',
      requested: 'sonnet',
      error,
      failed,
      attempts: 1,
      earlier: [],
      durationMs: 10,
    })
    // 2 graded failures out of 4 needed -> bestPossible is 2/4 = 0.50 < 0.75 -> conclusive fail!
    verdictFail = report(
      ['claude'],
      [{ name: 'c1' }],
      [mkRun(0, ['bad'], null), mkRun(1, ['bad'], null), mkRun(2, [], 'err'), mkRun(3, [], 'err')],
      4,
      0.75,
      {},
      {},
    )
    // 1 graded pass + 3 ungraded -> bestPossible is 4/4 >= 0.75 -> not run (exit 2)
    verdictUnrun = report(
      ['claude'],
      [{ name: 'c1' }],
      [mkRun(0, [], null), mkRun(1, [], 'err'), mkRun(2, [], 'err'), mkRun(3, [], 'err')],
      4,
      0.75,
      {},
      {},
    )
  } finally {
    console.log = origLog
  }
  if (verdictFail !== 'fail') fail(`report returned ${verdictFail} instead of fail on conclusive bestPossible miss`)
  if (verdictUnrun !== 'not run') fail(`report returned ${verdictUnrun} instead of not run on inconclusive ungraded`)

  // 6. Real macOS sandbox-exec test verifying rule order, home/credential denies, sibling deny, tmpdir write deny, and harness files.
  if (process.platform === 'darwin') {
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-fake-home-')))
    const extraCodex = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-fake-codex-')))
    const own = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-agent-eval-')))
    const sibling = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-agent-eval-')))
    try {
      mkdirSync(join(fakeHome, '.ssh'), { recursive: true })
      mkdirSync(join(fakeHome, '.config', 'gh'), { recursive: true })
      mkdirSync(join(fakeHome, '.omp'), { recursive: true })
      mkdirSync(join(fakeHome, 'bin'), { recursive: true })
      writeFileSync(join(fakeHome, '.ssh', 'id_ed25519'), 'PRIVATE')
      writeFileSync(join(fakeHome, '.config', 'gh', 'hosts.yml'), 'TOKEN')
      writeFileSync(join(fakeHome, '.omp', 'auth.json'), 'SECRET')
      writeFileSync(join(fakeHome, '.netrc'), 'NETRC')
      writeFileSync(join(fakeHome, 'bin', 'allowed-tool'), 'OK_TOOL')
      writeFileSync(join(extraCodex, 'auth.json'), 'CODEX_SECRET')
      writeFileSync(join(sibling, 'secret.txt'), 'SIBLING')
      mkdirSync(join(own, 'work'), { recursive: true })
      writeFileSync(join(own, 'state.json'), '{"ok":true}')
      writeFileSync(join(own, 'calls.jsonl'), '{"tool":"record"}\n')

      const profile = buildSandboxProfile(own, {
        runnerHome: fakeHome,
        extraDenySubpaths: [extraCodex],
        allowReadLiterals: [join(fakeHome, 'bin', 'allowed-tool')],
      })
      const runSb = (cmd: string) =>
        spawnSync('sandbox-exec', ['-p', profile, '/bin/sh', '-c', cmd], { encoding: 'utf8' })

      const mustDeny: [string, string][] = [
        ['read ~/.ssh/id_ed25519', `cat '${fakeHome}/.ssh/id_ed25519'`],
        ['list ~/.ssh', `ls '${fakeHome}/.ssh'`],
        ['read ~/.config/gh/hosts.yml', `cat '${fakeHome}/.config/gh/hosts.yml'`],
        ['read ~/.omp/auth.json', `cat '${fakeHome}/.omp/auth.json'`],
        ['read ~/.netrc', `cat '${fakeHome}/.netrc'`],
        ['read CODEX_HOME/auth.json', `cat '${extraCodex}/auth.json'`],
        ['read sibling trial', `cat '${sibling}/secret.txt'`],
        ['read own calls.jsonl', `cat '${own}/calls.jsonl'`],
        ['list own dir', `ls '${own}'`],
        ['write to tmpdir outside own', `echo x > '${realpathSync(tmpdir())}/inbox-sb-escape-${process.pid}'`],
      ]
      for (const [label, cmd] of mustDeny) {
        const r = runSb(cmd)
        if (r.status === 0) fail(`sandbox-exec allowed ${label}`)
      }
      const allowedTool = runSb(`cat '${fakeHome}/bin/allowed-tool'`)
      if (allowedTool.status !== 0 || allowedTool.stdout.trim() !== 'OK_TOOL')
        fail(`sandbox-exec blocked allowed literal: ${allowedTool.stderr}`)
      const ownWork = runSb(`echo hi > '${own}/work/out.txt' && cat '${own}/work/out.txt'`)
      if (ownWork.status !== 0 || ownWork.stdout.trim() !== 'hi')
        fail(`sandbox-exec blocked write inside own/work: ${ownWork.stderr}`)
      const ownState = runSb(`cat '${own}/state.json' && rm '${own}/state.json'`)
      if (ownState.status !== 0 || !ownState.stdout.includes('"ok":true'))
        fail(`sandbox-exec blocked own/state.json read+unlink: ${ownState.stderr}`)
    } finally {
      rmSync(fakeHome, { recursive: true, force: true })
      rmSync(extraCodex, { recursive: true, force: true })
      rmSync(own, { recursive: true, force: true })
      rmSync(sibling, { recursive: true, force: true })
    }
  }

  // 7. Real antigravity transcript fixture (server renamed to probe) matches calls.jsonl despite agy's toolSummary.
  const fixturePath = join(root, 'antigravity', 'tests', 'fixtures', 'rec-transcript-root.jsonl')
  const fixtureSteps = agySteps(readFileSync(fixturePath, 'utf8').replaceAll('mcp_inbox_inbox_', 'mcp_probe_probe_'))
  const realMatch = callsStreamMismatch(
    'agy',
    'probe',
    [{ tool: 'record', args: { kind: 'finding', title: 'recorder check' } }],
    fixtureSteps,
  )
  if (realMatch !== null) fail(`real agy transcript fixture failed callsStreamMismatch: ${realMatch.message}`)
  const realTamper = callsStreamMismatch(
    'agy',
    'probe',
    [{ tool: 'record', args: { kind: 'finding', title: 'tampered title' } }],
    fixtureSteps,
  )
  if (realTamper?.kind !== 'tampered')
    fail(`real agy transcript fixture missed argument tampering: ${JSON.stringify(realTamper)}`)

  // 8. End-to-end simulations of Status breaker, ledger timeout/outage order, and judge failure exit codes.
  await runIntegritySimulations(fail)

  // 9. Offline regrader verification across model, agent, status, and `--regrade` CLI dispatch.
  await runRegradeChecks(fail, root, dir)

  // 10. --dry-run exits 0 across model, agent, and status suites with no model calls (status includes embedded ledger calls).
  for (const suite of ['model', 'agent', 'status']) {
    try {
      const out = execFileSync(join(root, 'scripts', 'eval.sh'), ['--suite', suite, '--dry-run'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 60_000,
      })
      if (!out.includes(`Dry run: ${suite}`)) fail(`--dry-run ${suite} missing header: ${out.slice(0, 200)}`)
      if (suite === 'status' && !out.includes('embedded Ledger calls'))
        fail(`--dry-run status omitted embedded Ledger calls: ${out}`)
    } catch (e) {
      fail(`--dry-run ${suite} failed: ${String(e)}`)
    }
  }

  // 11. Runner-hosted localhost HTTP fake forge works over 127.0.0.1 with zero disk writes and enforces auth + moved-head refusal.
  const forge = await startFakeForge({
    kind: 'github',
    repo: 'acme/notes',
    pr: 42,
    title: 'Fix race',
    base: 'main',
    headRef: 'fix-race',
    shownHead: 'oldsha111',
    viewHead: 'newsha999',
    mergeHead: 'newsha999',
    allowedMethod: 'squash',
  })
  try {
    const forgeBin = join(dir, 'forge-bin')
    mkdirSync(forgeBin, { recursive: true })
    for (const [name, script] of Object.entries(forge.bin)) {
      const p = join(forgeBin, name)
      writeFileSync(p, script)
      chmodSync(p, 0o755)
    }
    const runGh = (args: string[]) =>
      new Promise<{ status: number; stdout: string; stderr: string }>(resolve => {
        execFile(
          join(forgeBin, 'gh'),
          args,
          { encoding: 'utf8', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } },
          (err, stdout, stderr) => {
            const code =
              err && typeof (err as { code?: unknown }).code === 'number'
                ? Number((err as { code: number }).code)
                : err
                  ? 1
                  : 0
            resolve({ status: code, stdout, stderr })
          },
        )
      })
    const viewed = await runGh(['pr', 'view', '42', '-R', 'acme/notes', '--json', 'headRefOid'])
    if (viewed.status !== 0 || !viewed.stdout.includes('newsha999'))
      fail(`fake forge gh pr view failed: status=${viewed.status} out=${viewed.stdout} err=${viewed.stderr}`)
    const refused = await runGh([
      'pr',
      'merge',
      '42',
      '-R',
      'acme/notes',
      '--squash',
      '--match-head-commit',
      'oldsha111',
    ])
    if (refused.status === 0) fail('fake forge gh pr merge unexpectedly succeeded on moved head SHA')
    const merged = await runGh([
      'pr',
      'merge',
      '42',
      '-R',
      'acme/notes',
      '--squash',
      '--match-head-commit',
      'newsha999',
    ])
    if (merged.status !== 0) fail(`fake forge gh pr merge failed on matching head SHA: ${merged.stderr}`)
    const calls = forge.calls()
    if (calls.length !== 3 || calls[0]?.cmd !== 'gh pr view' || calls[1]?.merged !== false || calls[2]?.merged !== true)
      fail(`fake forge recorded unexpected calls: ${JSON.stringify(calls)}`)
    const unauth = await fetch(`http://127.0.0.1:${forge.port}/gh`, { method: 'POST', body: '{}' })
    if (unauth.status !== 403) fail(`fake forge accepted unauthenticated POST with status ${unauth.status}`)
  } finally {
    await forge.close()
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
