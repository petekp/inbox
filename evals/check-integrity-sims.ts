import { CallBudget, HostCircuitBreaker } from './eval-budget'
import { isAuthOrQuotaError } from './eval-isolation'
import { report, runJobs, verdictExitCode } from './harness'
import type { Job, Run } from './harness'
import { classifyLedgerOutcome } from './model-agents'
import { gradeReplay } from './status-grade'
import { collectStatusRecords, createStatusModelCall } from './status-model-call'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'
import { checkpointIssue, holdFailures, isBlocking, layerTests, statusExitCode } from './status-report'

/** End-to-end deterministic simulations of Status breaker, ledger timeout/outage order, and judge failure exit codes. */
export async function runIntegritySimulations(fail: (msg: string) => void): Promise<void> {
  // (a) 40 Status-shaped replays hitting quota through runJobs: breaker opens after 3 hits and skips remaining replays.
  {
    const statusBreaker = new HostCircuitBreaker(3)
    const statusBudget = new CallBudget(200)
    const statusCalls = { claude: 0, codex: 0, agy: 0 }
    const replay = REPLAYS.find(r => r.name === 'long-turn')!
    let underlyingCalls = 0
    const statusJobs: Job<Run>[] = Array.from({ length: 40 }, (_, n) => ({
      agent: 'codex',
      go: async () => {
        const ask = createStatusModelCall({
          agent: 'codex',
          breaker: statusBreaker,
          budget: statusBudget,
          statusCalls,
          statusCallsMax: 200,
          callRetries: 2,
          wait: async () => {},
          ask: async () => {
            underlyingCalls++
            return { text: null, callMs: 50, error: "You've hit your limit · resets 4pm" }
          },
        })
        const steps = await runReplay(replay, { agent: 'codex', ask })
        const graded = gradeReplay(replay, steps)
        const { failed, error, incompleteReason } = await collectStatusRecords({
          agent: 'codex',
          replay,
          steps,
          graded,
          isJudging: false,
          judge: async () => ({ answer: null, verdicts: null, costUsd: null }),
          breaker: statusBreaker,
        })
        return {
          agent: 'codex',
          name: replay.name,
          run: n,
          model: null,
          requested: 'codex',
          error,
          ...(incompleteReason ? { incompleteReason } : {}),
          failed,
          attempts: 1,
          earlier: [],
          durationMs: 0,
        }
      },
      unrun: error => ({
        agent: 'codex',
        name: replay.name,
        run: n,
        model: null,
        requested: 'codex',
        error,
        failed: [],
        attempts: 1,
        earlier: [],
        durationMs: 0,
      }),
    }))
    const { results: statusSim } = await runJobs(statusJobs, () => {}, 0, { breaker: statusBreaker })
    const skippedCount = statusSim.filter(r => r.error?.includes('circuit breaker open')).length
    const incompleteCount = statusSim.filter(r => r.error === null && Boolean(r.incompleteReason)).length
    if (!statusBreaker.isOpen('codex')) fail('Status 40-replay simulation did not open breaker')
    if (underlyingCalls > 6) fail(`Status 40-replay simulation made ${underlyingCalls} calls (expected <= 6)`)
    if (skippedCount < 34) fail(`Status 40-replay simulation only skipped ${skippedCount} runs (expected >= 34)`)
    if (incompleteCount < 3)
      fail(`Status 40-replay simulation recorded ${incompleteCount} incomplete runs (expected >= 3)`)
  }

  // (b) Slow connection error / outage vs real timeout through classifyLedgerOutcome -> report() -> verdictExitCode().
  {
    const mkLedgerRun = (run: number, ms: number, errText: string | null, isTimedOut: boolean): Run => {
      const isOutage = isAuthOrQuotaError(errText)
      const outcome = classifyLedgerOutcome(null, ms, 45_000, isOutage, isTimedOut)
      return {
        agent: 'claude',
        name: 'slow-case',
        run,
        model: null,
        requested: 'sonnet',
        error: outcome === 'overLimit' ? null : (errText ?? 'no answer'),
        ...(outcome === 'outage' ? { isOutage: true } : {}),
        failed: outcome === 'overLimit' ? [`took ${Math.round(ms / 1000)} s`] : [],
        attempts: 1,
        earlier: [],
        durationMs: ms,
      }
    }
    const orig = console.log
    console.log = () => {}
    let slowConnExit: number
    let slowOutageExit: number
    let realTimeoutExit: number
    try {
      // 4 runs hit a Claude connection error after 46s (not timed out by runner) -> ungraded (exit 2), NOT fail (exit 1).
      slowConnExit = verdictExitCode(
        null,
        report(
          ['claude'],
          [{ name: 'slow-case' }],
          Array.from({ length: 4 }, (_, i) => mkLedgerRun(i, 46_000, 'claude exited 1: ECONNRESET', false)),
          4,
          0.75,
          {},
          {},
        ),
      )
      // 4 runs hit overloaded error after 46s -> ungraded (exit 2).
      slowOutageExit = verdictExitCode(
        null,
        report(
          ['claude'],
          [{ name: 'slow-case' }],
          Array.from({ length: 4 }, (_, i) => mkLedgerRun(i, 46_000, 'overloaded_error: api is overloaded', false)),
          4,
          0.75,
          {},
          {},
        ),
      )
      // 4 runs really stopped at the host's time limit (isTimedOut: true) -> graded failure (exit 1).
      realTimeoutExit = verdictExitCode(
        null,
        report(
          ['claude'],
          [{ name: 'slow-case' }],
          Array.from({ length: 4 }, (_, i) => mkLedgerRun(i, 120_000, 'codex exec timed out after 120 s', true)),
          4,
          0.75,
          {},
          {},
        ),
      )
    } finally {
      console.log = orig
    }
    if (slowConnExit !== 2) fail(`slow connection error ledger simulation exited ${slowConnExit} instead of 2`)
    if (slowOutageExit !== 2) fail(`slow outage ledger simulation exited ${slowOutageExit} instead of 2`)
    if (realTimeoutExit !== 1) fail(`real timeout ledger simulation exited ${realTimeoutExit} instead of 1`)
  }

  // (c) Unreadable judge answer vs unexpected judge evidence vs judge throw through to statusExitCode().
  {
    const judgeBreaker = new HostCircuitBreaker(3)
    const replay = REPLAYS.find(r => r.name === 'long-turn')!
    const stepAnswers = [
      [
        'DONE: s1 | fast on large libraries',
        'SET: s2 | working | ranks by match, recency not in yet',
        'GOAL: Fast note search with recent notes first | done Large libraries quicker: 0.3 s on large libraries; working Recent notes first: recency not in yet',
        'SERVES: s1 | Large libraries quicker',
        'SERVES: s2 | Recent notes first',
        'SERVES: s3 | -',
      ].join('\n'),
      'SET: s2 | working | reading the ranking code',
      'UNCHANGED',
    ]
    const { results: judgeSim } = await runJobs(
      Array.from({ length: 3 }, (_, n) => ({
        agent: 'claude',
        go: async () => {
          let idx = 0
          const steps = await runReplay(replay, {
            agent: 'claude',
            ask: async () => ({ text: stepAnswers[idx++] ?? 'UNCHANGED', callMs: 50 }),
          })
          const graded = gradeReplay(replay, steps)
          const { records, failed, error, incompleteReason } = await collectStatusRecords({
            agent: 'claude',
            replay,
            steps,
            graded,
            isJudging: true,
            breaker: judgeBreaker,
            judge: async () => {
              throw new Error("the judge gave no answer: You've hit your limit")
            },
          })
          return {
            agent: 'claude',
            name: replay.name,
            run: n,
            model: null,
            requested: 'sonnet',
            error,
            ...(incompleteReason ? { incompleteReason } : {}),
            failed,
            attempts: 1,
            earlier: [],
            durationMs: 0,
            steps: records,
          }
        },
        unrun: error => ({
          agent: 'claude',
          name: replay.name,
          run: n,
          model: null,
          requested: 'sonnet',
          error,
          failed: [],
          attempts: 1,
          earlier: [],
          durationMs: 0,
          steps: [],
        }),
      })),
      () => {},
      0,
      { breaker: judgeBreaker },
    )
    if (!judgeBreaker.isOpen('claude'))
      fail('judge throw simulation did not keep Claude breaker open across 3 judge quota errors')
    const gradedRuns = judgeSim.filter(r => !r.error)
    if (gradedRuns.length !== 3) fail(`judge throw simulation dropped runs (kept ${gradedRuns.length} of 3)`)
    const tests = layerTests([{ replay, runs: gradedRuns }], ['claude'], true)
    const target = tests.find(t => t.name === 'long-turn step 2 no-news-no-move')
    if (!target || target.failures !== 3)
      fail(`judge throw simulation lost rule failures in layerTests: ${JSON.stringify(target)}`)

    // Six runs with planted rule failure + unreadable judge answer -> exit 1; invalid evidence -> exit 2.
    const unreadableRuns = await Promise.all(
      [0, 1, 2, 3, 4, 5].map(async n => {
        const agent = n < 3 ? ('claude' as const) : ('codex' as const)
        let idx = 0
        const steps = await runReplay(replay, {
          agent,
          ask: async () => ({ text: stepAnswers[idx++] ?? 'UNCHANGED', callMs: 50 }),
        })
        const graded = gradeReplay(replay, steps)
        const { records, error, incompleteReason } = await collectStatusRecords({
          agent,
          replay,
          steps,
          graded,
          isJudging: true,
          breaker: new HostCircuitBreaker(3),
          judge: async () => ({ answer: 'prose without table', verdicts: null, costUsd: 0.01 }),
        })
        return { agent, name: replay.name, run: n % 3, error, incompleteReason, steps: records }
      }),
    )
    const unreadableCases = [{ replay, runs: unreadableRuns.filter(r => !r.error) }]
    const unreadableExit = statusExitCode({
      stopped: null,
      isFailed:
        layerTests(unreadableCases, ['claude', 'codex'], true).some(isBlocking) ||
        holdFailures(unreadableCases).length > 0,
      hasIncomplete: unreadableRuns.some(r => r.error || r.incompleteReason),
    })
    if (unreadableExit !== 1) fail(`unreadable judge answer with 6 rule failures exited ${unreadableExit} instead of 1`)
    const invalidRuns = unreadableRuns.map(r => {
      const badSteps = r.steps.map((s, i) => (i === 1 ? { ...s, judge: { answer: 'x', verdicts: null } } : s))
      const issue = checkpointIssue(replay, badSteps, true)
      return { ...r, error: issue?.kind === 'invalid' ? issue.message : null, steps: badSteps }
    })
    const invalidCases = [{ replay, runs: invalidRuns.filter(r => !r.error) }]
    const invalidExit = statusExitCode({
      stopped: null,
      isFailed:
        layerTests(invalidCases, ['claude', 'codex'], true).some(isBlocking) || holdFailures(invalidCases).length > 0,
      hasIncomplete: invalidRuns.some(r => r.error || r.incompleteReason),
    })
    if (invalidExit !== 2) fail(`unexpected judge evidence exited ${invalidExit} instead of 2`)
  }
}
