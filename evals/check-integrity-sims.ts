import { CallBudget, HostCircuitBreaker } from './eval-budget'
import { isAuthOrQuotaError } from './eval-isolation'
import { report, runJobs, verdictExitCode } from './harness'
import type { Job, Run } from './harness'
import { classifyLedgerOutcome } from './model-agents'
import { gradeReplay } from './status-grade'
import { collectStatusRecords, createStatusModelCall } from './status-model-call'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'

/** End-to-end deterministic simulations of Status breaker, and ledger timeout/outage order. */
export async function runIntegritySimulations(fail: (msg: string) => void): Promise<void> {
  // Runs one after another at $0.10 each: no run starts once $0.30 is reported.
  {
    const costBudget = new CallBudget(100, 0.3)
    const base = { agent: 'claude', name: 'cost', model: null, requested: 'opus', failed: [], attempts: 1, earlier: [] }
    let started = 0
    const costJobs: Job<Run>[] = Array.from({ length: 6 }, (_, run) => ({
      agent: 'claude',
      go: async () => ({ ...base, run, error: null, durationMs: 0, costUsd: started++ >= 0 ? 0.1 : null }),
      unrun: error => ({ ...base, run, error, durationMs: 0 }),
    }))
    const { results } = await runJobs(costJobs, () => {}, 0, { budget: costBudget, parallel: 1 })
    const refused = results.filter(r => r.error?.includes('cost budget reached')).length
    if (started !== 3 || refused !== 3)
      fail(`the cost stop started ${started} runs and refused ${refused}, expected 3 and 3`)
  }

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
        const { failed, incompleteReason } = collectStatusRecords({ replay, steps, graded })
        return {
          agent: 'codex',
          name: replay.name,
          run: n,
          model: null,
          requested: 'codex',
          error: null,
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
        ),
      )
    } finally {
      console.log = orig
    }
    if (slowConnExit !== 2) fail(`slow connection error ledger simulation exited ${slowConnExit} instead of 2`)
    if (slowOutageExit !== 2) fail(`slow outage ledger simulation exited ${slowOutageExit} instead of 2`)
    if (realTimeoutExit !== 1) fail(`real timeout ledger simulation exited ${realTimeoutExit} instead of 1`)
  }
}
