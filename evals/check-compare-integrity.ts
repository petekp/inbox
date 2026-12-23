import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { statusHoldRegressions, tallyTrials } from './compare-exec'
import type { CompareTrial } from './compare-exec'
import { diffCallSettings, loadControlSlice, loadHeadSlice, validateControlRef } from './compare-export'
import { REPLAYS } from './status-replays'

/**
 * Verifies `--compare` integrity with zero model calls:
 * - CLI validation exits 2 for unknown `--case`/`--replay`, empty `--suite`, and incompatible suite/host pairs.
 * - `--compare --aa --case <model-case>` does not drag in Status replays.
 * - Real git repo checks control-arm allowlist (`origin/next`, `v*` tag), untrusted refusal, and pre-exporter refusal.
 * - `diffCallSettings` flags mismatched model/effort/maxTokens settings.
 * - `statusHoldRegressions` compares by `(host, replay, step, rule)` regardless of run number.
 */
export async function runCompareIntegrityChecks(fail: (msg: string) => void, root: string, dir: string) {
  const evalSh = join(root, 'scripts', 'eval.sh')
  const runEval = (args: string[]) => spawnSync(evalSh, args, { cwd: root, encoding: 'utf8', timeout: 60_000 })

  // 1. --compare --aa --dry-run on model/claude caps broad impact and prints omitted coverage.
  const aaModel = runEval(['--compare', '--aa', '--suite', 'model', '--agent', 'claude', '--runs', '4', '--dry-run'])
  if (
    aaModel.status !== 0 ||
    !aaModel.stdout.includes('Dry run: compare') ||
    !aaModel.stdout.includes('omitted by cap')
  )
    fail(
      `--compare --aa --dry-run missing expected summary: ${aaModel.stdout.slice(0, 250)} ${aaModel.stderr.slice(0, 200)}`,
    )

  // 2. --compare --aa --case <model-case> --dry-run does not drag in Status replays.
  const aaSingle = runEval(['--compare', '--aa', '--case', 'approval-gate-is-question', '--runs', '4', '--dry-run'])
  if (aaSingle.status !== 0 || aaSingle.stdout.includes('status/claude'))
    fail(
      `--compare --aa --case dragged in status or failed: ${aaSingle.stdout.slice(0, 250)} ${aaSingle.stderr.slice(0, 200)}`,
    )

  // 3. Invalid selections must exit 2, never 0 "pass".
  const invalidCases: [string, string[]][] = [
    ['unknown --case', ['--compare', '--aa', '--case', 'no-such-case', '--dry-run']],
    ['unknown --replay', ['--compare', '--aa', '--replay', 'no-such-replay', '--dry-run']],
    ['incompatible model+omp', ['--compare', '--aa', '--suite', 'model', '--agent', 'omp', '--dry-run']],
    ['empty --suite', ['--compare', '--aa', '--suite', '', '--dry-run']],
    [
      '--case on status',
      ['--compare', '--aa', '--suite', 'status', '--case', 'approval-gate-is-question', '--dry-run'],
    ],
    ['--runs 1 too small', ['--compare', '--aa', '--case', 'approval-gate-is-question', '--runs', '1', '--dry-run']],
    ['--runs 2 too small', ['--compare', '--aa', '--case', 'approval-gate-is-question', '--runs', '2', '--dry-run']],
    [
      '--confirm-runs 5 too small',
      ['--compare', '--aa', '--case', 'approval-gate-is-question', '--runs', '4', '--confirm-runs', '5', '--dry-run'],
    ],
  ]
  for (const [label, args] of invalidCases) {
    const r = runEval(args)
    if (r.status !== 2) fail(`--compare ${label} exited ${String(r.status)} instead of 2: ${r.stdout} ${r.stderr}`)
  }

  // 4. diffCallSettings catches mismatched call settings.
  const head = loadHeadSlice(root)
  const altered = { ...head.callSettings, codexInboxModel: 'other-model', modInboxMaxTokens: 9999 }
  const diffs = diffCallSettings(head.callSettings, altered)
  if (!diffs.some(d => d.startsWith('codexInboxModel:')) || !diffs.some(d => d.startsWith('modInboxMaxTokens:')))
    fail(`diffCallSettings missed expected diffs: ${diffs.join('; ')}`)
  if (diffCallSettings(head.callSettings, head.callSettings).length !== 0)
    fail('diffCallSettings reported diffs for identical settings')

  // 5. statusHoldRegressions compares by (host, replay, step, rule), never run number.
  const sampleReplay = REPLAYS[0]
  if (sampleReplay) {
    const mkTrial = (arm: 'candidate' | 'control', run: number, rule: string, failed: boolean): CompareTrial => ({
      suite: 'status',
      stage: 'stage1',
      arm,
      agent: 'claude',
      name: sampleReplay.name,
      run,
      model: 'claude-sonnet-5-6',
      requested: 'sonnet',
      error: null,
      failed: failed ? [rule] : [],
      attempts: 1,
      earlier: [],
      durationMs: 10,
      steps: [
        {
          label: sampleReplay.steps[0]?.label ?? 's0',
          page: '',
          calls: [],
          isStatusFailed: false,
          rules: [
            {
              rule,
              property: 0,
              isHold: true,
              isOpportunity: true,
              failures: failed ? [`detail on run ${run}`] : [],
              fresh: failed ? [`detail on run ${run}`] : [],
              until: null,
            },
          ],
        },
      ],
    })
    const sameHoldDifferentRun = statusHoldRegressions(
      [sampleReplay],
      [mkTrial('control', 0, 'rendered-page', true), mkTrial('candidate', 20, 'rendered-page', true)],
    )
    if (sameHoldDifferentRun.length !== 0)
      fail(`statusHoldRegressions falsely blocked shared hold across runs: ${sameHoldDifferentRun.join(', ')}`)

    const candOnlyHold = statusHoldRegressions(
      [sampleReplay],
      [mkTrial('control', 0, 'rendered-page', false), mkTrial('candidate', 3, 'rendered-page', true)],
    )
    if (candOnlyHold.length !== 1)
      fail(`statusHoldRegressions missed candidate-only hold regression: ${JSON.stringify(candOnlyHold)}`)

    // 5b. Status tallyTrials counts per (rule, step) so an already-failing rule never masks another rule's regression.
    const mkRuleTrial = (arm: 'candidate' | 'control', run: number, failB: boolean): CompareTrial => ({
      ...mkTrial(arm, run, 'rule-a', true),
      steps: [
        {
          label: sampleReplay.steps[0]?.label ?? 's0',
          page: '',
          calls: [],
          isStatusFailed: false,
          rules: [
            {
              rule: 'rule-a',
              property: 0,
              isHold: false,
              isOpportunity: true,
              failures: ['always'],
              fresh: ['always'],
              until: null,
            },
            {
              rule: 'rule-b',
              property: 1,
              isHold: false,
              isOpportunity: true,
              failures: failB ? ['regressed'] : [],
              fresh: failB ? ['regressed'] : [],
              until: null,
            },
          ],
        },
      ],
    })
    const perRule = tallyTrials(
      [{ suite: 'status', host: 'claude', name: sampleReplay.name, replay: sampleReplay }],
      [mkRuleTrial('control', 0, false), mkRuleTrial('candidate', 0, true)],
    )
    const ruleA = perRule.find(c => c.name.endsWith('::rule-a'))
    const ruleB = perRule.find(c => c.name.endsWith('::rule-b'))
    if (!ruleA || ruleA.ctrlFails !== 1 || ruleA.candFails !== 1)
      fail(`per-rule status tally miscounted rule-a: ${JSON.stringify(ruleA)}`)
    if (!ruleB || ruleB.ctrlFails !== 0 || ruleB.candFails !== 1)
      fail(`per-rule status tally failed to isolate rule-b regression: ${JSON.stringify(ruleB)}`)
  }

  // 5c. --release dry-run, minimum run guards, partial-subset omission listing, and admission refusal.
  const relDry = runEval(['--release', '--dry-run'])
  if (relDry.status !== 0 || !relDry.stdout.includes('Dry run: release, 10 endpoint(s), 120 planned call(s)'))
    fail(`--release --dry-run failed: ${relDry.stdout.slice(0, 250)} ${relDry.stderr.slice(0, 200)}`)
  const relCalDry = runEval(['--release', '--calibrate', '--dry-run'])
  if (
    relCalDry.status !== 0 ||
    !relCalDry.stdout.includes('Dry run: release-calibrate, 10 endpoint(s), 240 planned call(s)')
  )
    fail(`--release --calibrate --dry-run failed: ${relCalDry.stdout.slice(0, 250)} ${relCalDry.stderr.slice(0, 200)}`)
  const relPartial = runEval(['--release', '--agent', 'both', '--dry-run'])
  if (
    relPartial.status !== 0 ||
    !relPartial.stdout.includes('Omitted endpoints (4 of 10):') ||
    !relPartial.stdout.includes('agent/omp/close-answered')
  )
    fail(`--release --agent both --dry-run did not list omitted endpoints: ${relPartial.stdout.slice(0, 350)}`)
  for (const [label, args] of [
    ['unknown endpoint', ['--release', '--endpoint', 'no-such-endpoint', '--dry-run']],
    ['--runs 1 too small', ['--release', '--runs', '1', '--dry-run']],
    ['--runs 11 too small', ['--release', '--runs', '11', '--dry-run']],
    ['--calibrate --runs 12 too small', ['--release', '--calibrate', '--runs', '12', '--dry-run']],
  ] as const) {
    const r = runEval([...args])
    if (r.status !== 2) fail(`--release ${label} exited ${String(r.status)} instead of 2: ${r.stdout} ${r.stderr}`)
  }
  const emptyAdmPath = join(dir, 'empty-admissions.json')
  writeFileSync(emptyAdmPath, JSON.stringify({ version: 1, maxFails: 2, minRuns: 24, admitted: {} }))
  const relUnadmitted = runEval(['--release', '--endpoint', 'model/claude/approval-gate', '--admissions', emptyAdmPath])
  if (relUnadmitted.status !== 2 || !relUnadmitted.stderr.includes('not admitted'))
    fail(
      `--release did not refuse unadmitted endpoint: exit=${String(relUnadmitted.status)} ${relUnadmitted.stdout} ${relUnadmitted.stderr}`,
    )

  // 6. Real git repo check of control-arm ref allowlist, pre-exporter refusal, and git-archive slice loading.
  const repo = join(dir, 'ctrl-repo')
  mkdirSync(join(repo, 'evals'), { recursive: true })
  mkdirSync(join(repo, 'node_modules', '.bin'), { recursive: true })
  const esbuildSrc = existsSync(join(root, 'node_modules', '.bin', 'esbuild'))
    ? join(root, 'node_modules', '.bin', 'esbuild')
    : join(root, 'codex', 'node_modules', '.bin', 'esbuild')
  writeFileSync(join(repo, 'node_modules', '.bin', 'esbuild'), `#!/bin/sh\nexec '${esbuildSrc}' "$@"\n`)
  chmodSync(join(repo, 'node_modules', '.bin', 'esbuild'), 0o755)
  const gitIn = (args: string[]) =>
    execFileSync('git', ['-C', repo, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    }).trim()
  gitIn(['init', '-b', 'next'])
  writeFileSync(join(repo, 'README.md'), 'legacy commit\n')
  gitIn(['add', 'README.md'])
  gitIn(['commit', '-m', 'legacy pre-exporter'])
  const legacySha = gitIn(['rev-parse', 'HEAD'])
  const stubSlice = `export const CONTROL_SLICE_VERSION = 1
export function exportControlSlice() {
  return {
    version: 1,
    callSettings: { claudeInboxModel: 'sonnet', claudeInboxEffort: 'low', claudeInboxMaxTokens: 3648, claudeInboxEnv: {}, codexInboxModel: 'm', agyInboxModel: 'm', agyInboxThoughtLevel: 'low', limits: { claudeReplyMs: 45000, claudeCatchUpMs: 90000, codexMs: 120000, agyMs: 120000 } },
    modelSystem: () => 'ctrl-sys',
  }
}
`
  writeFileSync(join(repo, 'evals', 'compare-slice.ts'), stubSlice)
  gitIn(['add', 'evals/compare-slice.ts'])
  gitIn(['commit', '-m', 'add compare slice'])
  const validSha = gitIn(['rev-parse', 'HEAD'])
  gitIn(['update-ref', 'refs/remotes/origin/next', validSha])
  gitIn(['checkout', '-b', 'v-tag-branch', validSha])
  writeFileSync(join(repo, 'evals', 'compare-slice.ts'), stubSlice.replace('ctrl-sys', 'tag-sys'))
  gitIn(['add', 'evals/compare-slice.ts'])
  gitIn(['commit', '-m', 'release tag commit'])
  gitIn(['tag', 'v9.9.9'])
  gitIn(['checkout', '-b', 'untrusted-branch', validSha])
  writeFileSync(join(repo, 'README.md'), 'untrusted\n')
  gitIn(['add', 'README.md'])
  gitIn(['commit', '-m', 'untrusted feature commit'])
  const untrustedSha = gitIn(['rev-parse', 'HEAD'])

  const loaded = await loadControlSlice(repo, 'origin/next')
  try {
    if (loaded.sha !== validSha || loaded.slice.modelSystem('claude') !== 'ctrl-sys')
      fail('loadControlSlice did not return expected origin/next slice')
  } finally {
    loaded.cleanup()
  }
  const loadedTag = await loadControlSlice(repo, 'v9.9.9')
  try {
    if (loadedTag.slice.modelSystem('claude') !== 'tag-sys') fail('loadControlSlice did not load v* release tag')
  } finally {
    loadedTag.cleanup()
  }
  let refusedLegacy = false
  try {
    validateControlRef(repo, legacySha)
  } catch (e) {
    refusedLegacy = String(e).includes('predates the compare control-arm exporter')
  }
  if (!refusedLegacy) fail('validateControlRef did not explicitly refuse a pre-exporter commit')
  let refusedUntrusted = false
  try {
    validateControlRef(repo, untrustedSha)
  } catch (e) {
    refusedUntrusted = String(e).includes('must be an ancestor of origin/next or a v* release tag')
  }
  if (!refusedUntrusted) fail('validateControlRef accepted an untrusted feature branch commit')
}
