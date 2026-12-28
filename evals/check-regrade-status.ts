import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { statusSystem } from '../core/domain/status-prompt'
import { BAD_RUNS } from '../tests/status-evals-bad-runs'
import { GOOD_RUNS } from '../tests/status-evals-runs'
import { sha256 } from './eval-receipts'
import { HOSTS } from './model-agents'
import { regradeStatusReceipts } from './regrade-status'
import type { StatusReceipt } from './regrade-status'
import { gradeReplay } from './status-grade'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`missing ${what}`)
  return value
}

/** Offline Status regrader and CLI checks (0 live model calls). */
export async function runStatusRegradeChecks(fail: (msg: string) => void, root: string, dir: string): Promise<void> {
  const expectExit = (label: string, got: number, want: number) => {
    if (got !== want) fail(`${label}: got exit ${got}, want ${want}`)
  }

  const replay = need(
    REPLAYS.find(r => r.name === 'long-turn'),
    'replay "long-turn"',
  )
  const goodAnswers = [...need(GOOD_RUNS['long-turn'], 'GOOD_RUNS["long-turn"]')]
  const steps = await runReplay(replay, {
    agent: 'claude',
    hash: sha256,
    ask: async () => ({ text: goodAnswers.shift() ?? 'UNCHANGED', callMs: 100 }),
  })
  const graded = gradeReplay(replay, steps)
  const stepRecords = steps.map((s, i) => ({
    label: s.label,
    page: s.text,
    calls: s.calls,
    isStatusFailed: s.isStatusFailed,
    rules: need(graded[i], `graded rules for long-turn step ${i}`),
  }))
  const cleanRun = { agent: 'claude', name: 'long-turn', run: 0, error: null, steps: stepRecords }
  const cleanStatusReceipt: StatusReceipt = {
    suite: 'status',
    isDirty: false,
    stopped: null,
    args: ['--agent', 'claude', '--replay', 'long-turn', '--runs', '1'],
    texts: { 'status systemText': sha256(statusSystem([], HOSTS.claude)), runner: 'ignored', models: 'm' },
    clis: { claude: '2.1.0' },
    results: [cleanRun],
  }
  expectExit(
    'status clean exact',
    (await regradeStatusReceipts([{ path: 'c.json', receipt: cleanStatusReceipt }], 'exact')).exitCode,
    0,
  )

  // Weakened serves-linked grader on milestone-work-done -> exit 4
  const mwd = need(
    REPLAYS.find(r => r.name === 'milestone-work-done'),
    'replay "milestone-work-done"',
  )
  const mwdBad = [...need(GOOD_RUNS['milestone-work-done'], 'GOOD_RUNS["milestone-work-done"]')]
  const mwdMutant = need(BAD_RUNS['milestone-work-done'], 'BAD_RUNS["milestone-work-done"]')
  mwdBad[mwdMutant.at] = mwdMutant.answer
  const mwdSteps = await runReplay(mwd, {
    agent: 'claude',
    hash: sha256,
    ask: async () => ({ text: mwdBad.shift() ?? 'NO CHANGE', callMs: 100 }),
  })
  const mwdGraded = gradeReplay(mwd, mwdSteps)
  const mwdReceipt: StatusReceipt = {
    ...cleanStatusReceipt,
    args: ['--agent', 'claude', '--replay', 'milestone-work-done', '--runs', '1'],
    results: [
      {
        agent: 'claude',
        name: 'milestone-work-done',
        run: 0,
        error: null,
        steps: mwdSteps.map((s, i) => ({
          label: s.label,
          page: s.text,
          calls: s.calls,
          isStatusFailed: s.isStatusFailed,
          rules: need(mwdGraded[i], `graded rules for milestone-work-done step ${i}`),
        })),
      },
    ],
  }
  const weakenedServes = await regradeStatusReceipts([{ path: 'mwd.json', receipt: mwdReceipt }], 'exact', {
    grade: (r, s) =>
      gradeReplay(r, s).map((rs, i) =>
        i < 2 ? rs.map(x => (x.rule === 'serves-linked' ? { ...x, failures: [], fresh: [] } : x)) : rs,
      ),
  })
  expectExit('status weakened serves-linked grader', weakenedServes.exitCode, 4)

  // Weakened isOpportunity / until / isHold graders -> exit 4
  const weakenedOpp = await regradeStatusReceipts([{ path: 'opp.json', receipt: cleanStatusReceipt }], 'exact', {
    grade: (r, s) => gradeReplay(r, s).map(rs => rs.map(x => ({ ...x, isOpportunity: false }))),
  })
  expectExit('status weakened isOpportunity grader', weakenedOpp.exitCode, 4)
  const weakenedUntil = await regradeStatusReceipts([{ path: 'until.json', receipt: cleanStatusReceipt }], 'exact', {
    grade: (r, s) =>
      gradeReplay(r, s).map(rs => rs.map(x => (x.rule === 'no-semicolons' ? { ...x, until: 'later' } : x))),
  })
  expectExit('status weakened until grader', weakenedUntil.exitCode, 4)
  const weakenedHold = await regradeStatusReceipts([{ path: 'hold.json', receipt: cleanStatusReceipt }], 'exact', {
    grade: (r, s) => gradeReplay(r, s).map(rs => rs.map(x => ({ ...x, isHold: false }))),
  })
  expectExit('status weakened isHold grader', weakenedHold.exitCode, 4)

  // Incomplete timeout run -> exit 2
  const opSteps = await runReplay(replay, {
    agent: 'claude',
    hash: sha256,
    ask: async () => ({ text: null, callMs: 95_000 }),
  })
  const opGraded = gradeReplay(replay, opSteps)
  const opReceipt: StatusReceipt = {
    ...cleanStatusReceipt,
    results: [
      {
        agent: 'claude',
        name: 'long-turn',
        run: 0,
        error: null,
        incompleteReason: 'operational failure at step 1',
        steps: opSteps.map((s, i) => ({
          label: s.label,
          page: s.text,
          calls: s.calls,
          isStatusFailed: s.isStatusFailed,
          ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
          rules: need(opGraded[i], `graded rules for timeout step ${i}`),
        })),
      },
    ],
  }
  expectExit(
    'status incomplete timeout run',
    (await regradeStatusReceipts([{ path: 'op.json', receipt: opReceipt }], 'exact')).exitCode,
    2,
  )
  const unJudgeReceipt: StatusReceipt = {
    ...cleanStatusReceipt,
    args: ['--agent', 'claude', '--replay', 'long-turn', '--runs', '1', '--judge'],
    results: [
      {
        agent: 'claude',
        name: 'long-turn',
        run: 0,
        error: null,
        steps: stepRecords.map((s, i) =>
          need(replay.steps[i], `long-turn replay step ${i}`).checkpoint
            ? {
                ...s,
                judge: { answer: 'unreadable prose', verdicts: [], refused: [], error: null, model: null, costUsd: 0 },
              }
            : s,
        ),
      },
    ],
  }
  expectExit(
    'status unreadable judge',
    (await regradeStatusReceipts([{ path: 'uj.json', receipt: unJudgeReceipt }], 'exact')).exitCode,
    0,
  )

  // Missing rules, missing isDirty, missing systemText, partial promptSha -> exit 2
  const missingRulesSteps = stepRecords.map((s, i) => (i === 0 ? ({ ...s, rules: undefined } as any) : s))
  expectExit(
    'status missing rules',
    (
      await regradeStatusReceipts(
        [{ path: 'r.json', receipt: { ...cleanStatusReceipt, results: [{ ...cleanRun, steps: missingRulesSteps }] } }],
        'exact',
      )
    ).exitCode,
    2,
  )
  const { isDirty: _d, ...noDirtyStatus } = cleanStatusReceipt
  expectExit(
    'status missing isDirty',
    (await regradeStatusReceipts([{ path: 'nd.json', receipt: noDirtyStatus }], 'exact')).exitCode,
    2,
  )
  expectExit(
    'status missing systemText',
    (
      await regradeStatusReceipts(
        [{ path: 'ns.json', receipt: { ...cleanStatusReceipt, texts: { models: 'm' } } }],
        'exact',
      )
    ).exitCode,
    2,
  )
  const partialShaSteps = stepRecords.map((s, i) =>
    i === 1 ? { ...s, calls: s.calls.map(({ promptSha: _, ...c }) => c) } : s,
  )
  expectExit(
    'status partial promptSha',
    (
      await regradeStatusReceipts(
        [{ path: 'ps.json', receipt: { ...cleanStatusReceipt, results: [{ ...cleanRun, steps: partialShaSteps }] } }],
        'exact',
      )
    ).exitCode,
    2,
  )

  // Status migrate caveats & "passes with flips"
  const sMig = await regradeStatusReceipts(
    [
      {
        path: 'mig.json',
        receipt: {
          ...cleanStatusReceipt,
          isDirty: true,
          texts: { models: 'm' },
          results: [
            {
              ...cleanRun,
              steps: stepRecords.map(s => ({ ...s, calls: s.calls.map(({ promptSha: _, ...c }) => c) })),
            },
          ],
        },
      },
    ],
    'migrate',
  )
  expectExit('status migrate dirty', sMig.exitCode, 0)
  if (sMig.stopped !== null) throw new Error(`status migrate unexpectedly stopped: ${sMig.stopped}`)
  const sMigLines = sMig.report.lines
  if (!sMigLines.some(l => l.includes('Caveats (migrate): 1 dirty, 1 unverified prompts, 1 unverified inputs')))
    fail(`status migrate missing caveats: ${sMigLines.join(' | ')}`)

  const flippedMigPath = join(dir, 'status-mig-flips.json')
  writeFileSync(
    flippedMigPath,
    JSON.stringify({
      ...cleanStatusReceipt,
      results: [
        {
          ...cleanRun,
          steps: stepRecords.map((s, i) =>
            i === 0 ? { ...s, rules: s.rules.map(x => ({ ...x, isOpportunity: false })) } : s,
          ),
        },
      ],
    }),
  )
  const cliMigFlips = spawnSync(
    join(root, 'scripts', 'eval.sh'),
    ['--regrade', 'status', '--mode', 'migrate', flippedMigPath],
    { cwd: root, encoding: 'utf8', timeout: 60_000 },
  )
  if (cliMigFlips.status !== 0 || !cliMigFlips.stdout.trimEnd().endsWith('passes with flips'))
    fail(`eval.sh --regrade status migrate flips: status=${cliMigFlips.status} out=${cliMigFlips.stdout.slice(-120)}`)

  // CLI clean receipt exits 0; unknown flag exits 2 cleanly (no stack trace)
  const statusPath = join(dir, 'status-receipt.json')
  writeFileSync(statusPath, JSON.stringify(cleanStatusReceipt))
  const cliOk = spawnSync(join(root, 'scripts', 'eval.sh'), ['--regrade', 'status', '--mode', 'exact', statusPath], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
  })
  if (cliOk.status !== 0 || !cliOk.stdout.includes('Flip report (status, exact):'))
    fail(`eval.sh --regrade status clean failed: status=${cliOk.status} out=${cliOk.stdout.slice(0, 200)}`)
  const cliBadFlag = spawnSync(join(root, 'scripts', 'eval.sh'), ['--regrade', 'status', '--bogus', statusPath], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
  })
  if (cliBadFlag.status !== 2 || cliBadFlag.stderr.includes('at parseArgs'))
    fail(`eval.sh --regrade unknown flag: status=${cliBadFlag.status} stderr=${cliBadFlag.stderr.slice(0, 200)}`)
}
