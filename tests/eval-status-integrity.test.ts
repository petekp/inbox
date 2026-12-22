import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CallBudget, HostCircuitBreaker } from '../evals/eval-budget'
import { gradeReplay, gradeStep } from '../evals/status-grade'
import {
  checkpointIssue,
  checkpointProblem,
  holdFailures,
  isBlocking,
  layerTests,
  statusExitCode,
} from '../evals/status-report'
import { JUDGE_CHECKS, parseJudgeAnswer } from '../evals/status-judge'
import { collectStatusRecords, createStatusModelCall } from '../evals/status-model-call'
import { REPLAYS } from '../evals/status-replays'
import { runReplay, startSession } from '../evals/status-replay'
import { statusPage } from '../core/view/status-page'
import { pageText } from '../evals/status-page-text'
import { GOOD_RUNS } from './status-evals-runs'

test('operational failure mutes its step and later steps while preserving failures on earlier delivered steps', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const good = [...GOOD_RUNS['long-turn']!]
  // Step 2 (index 1) has a planted regression; step 3 (index 2, catch-up) times out past Claude's 90s catch-up limit.
  const answers = [...good]
  answers[1] = 'SET: s2 | working | reading the ranking code'
  let callIndex = 0
  const steps = await runReplay(replay, {
    agent: 'claude',
    ask: async prompt => {
      if (prompt.includes('<your-answer>')) return { text: 'not valid status lines', callMs: 100 }
      const i = callIndex++
      if (i === 2) return { text: null, callMs: 95_000 }
      return { text: answers[i] ?? 'NO CHANGE', callMs: 100 }
    },
  })
  expect(steps[2]!.calls[0]!.outcome).toBe('timeout')
  expect(steps[2]!.isOperationalFailure).toBe(true)
  const graded = gradeReplay(replay, steps)
  // Earlier delivered step 2 keeps its real failure.
  expect(graded[1]!.find(r => r.rule === 'no-news-no-move')!.failures.length).toBeGreaterThan(0)
  // Step 3 (operational failure) mutes semantic rules except failure-shown.
  const step3Semantic = graded[2]!.filter(r => r.rule !== 'failure-shown')
  expect(step3Semantic.every(r => !r.isOpportunity && r.failures.length === 0)).toBe(true)
  // And the preserved step-2 failure reaches layerTests when the run stays graded (error: null).
  const judgeAnswer = JUDGE_CHECKS.map(c => `${c.id} | pass | Looks right.`).join('\n')
  const judge = { answer: judgeAnswer, verdicts: parseJudgeAnswer(judgeAnswer) }
  const runRecord = {
    agent: 'claude',
    name: replay.name,
    run: 0,
    error: null,
    steps: steps.map((s, i) => ({
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
      rules: graded[i]!,
      ...(i === 0 ? { judge } : {}),
    })),
  }
  const tests = layerTests([{ replay, runs: [runRecord] }], ['claude'], false)
  const target = tests.find(t => t.name === 'long-turn step 2 no-news-no-move')
  expect(target?.failures).toBe(1)
  // Step 3's checkpoint is muted by the operational failure, so checkpointProblem accepts no judge on step 3.
  expect(checkpointProblem(replay, runRecord.steps, true)).toBeNull()
  // And when step 2 times out (>45s mid-turn), step 3 after it is completely muted.
  let idx2 = 0
  const stepsAfterOp = await runReplay(replay, {
    agent: 'claude',
    ask: async () => {
      const i = idx2++
      if (i === 1) return { text: null, callMs: 50_000 }
      return { text: good[i] ?? 'NO CHANGE', callMs: 100 }
    },
  })
  const gradedAfterOp = gradeReplay(replay, stepsAfterOp)
  expect(gradedAfterOp[2]!.every(r => !r.isOpportunity && r.failures.length === 0)).toBe(true)
})

test('createStatusModelCall keeps earlier delivered failures across a within-time network failure and reports quota errors to breaker', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const good = [...GOOD_RUNS['long-turn']!]
  const answers = [...good]
  answers[1] = 'SET: s2 | working | reading the ranking code'
  // Build a 12-step replay where step 3 (index 1, after step 1) fails a rule and step 12 (index 11) hits a network error.
  const repeatedMidTurn = replay.steps[1]!
  const twelveSteps = [
    replay.steps[0]!,
    replay.steps[1]!,
    ...Array.from({ length: 10 }, (_, k) => ({ ...repeatedMidTurn, label: `extra mid-turn ${k + 3}`, at: 30 + k * 5 })),
  ]
  const longReplay = { ...replay, steps: twelveSteps }
  const breaker = new HostCircuitBreaker(3)
  const budget = new CallBudget(100)
  const statusCalls = { claude: 0, codex: 0, agy: 0 }
  let stepCall = 0
  let step12Tries = 0
  const ask = createStatusModelCall({
    agent: 'claude',
    breaker,
    budget,
    statusCalls,
    statusCallsMax: 100,
    callRetries: 2,
    retryWaitMs: 0,
    wait: async () => {},
    ask: async () => {
      if (stepCall === 11) {
        step12Tries++
        return { text: null, callMs: 100, error: 'ECONNRESET: network failure' }
      }
      const i = stepCall++
      return { text: i < 2 ? answers[i]! : 'NO CHANGE', callMs: 100 }
    },
  })
  const steps = await runReplay(longReplay, { agent: 'claude', ask })
  expect(steps.length).toBe(12)
  expect(step12Tries).toBe(3)
  expect(steps[11]!.calls[0]!.outcome).toBe('infraError')
  expect(steps[11]!.calls[0]!.error).toContain('ECONNRESET')
  expect(steps[11]!.isOperationalFailure).toBe(true)
  const graded = gradeReplay(longReplay, steps)
  expect(graded[1]!.find(r => r.rule === 'no-news-no-move')!.failures.length).toBeGreaterThan(0)
  expect(
    graded[11]!.filter(r => r.rule !== 'failure-shown').every(r => !r.isOpportunity && r.failures.length === 0),
  ).toBe(true)
  // Quota errors from createStatusModelCall notify breaker without retrying and open it after 3 hits.
  for (let i = 0; i < 3; i++) {
    const quotaAsk = createStatusModelCall({
      agent: 'codex',
      breaker,
      budget,
      statusCalls,
      statusCallsMax: 100,
      callRetries: 2,
      wait: async () => {},
      ask: async () => ({ text: null, callMs: 100, error: "You've hit your limit · resets 4pm" }),
    })
    const res = await quotaAsk('p', 's', { call: 'status', reads: 'reply', isRetry: false })
    expect(res.outcome).toBe('infraError')
  }
  expect(breaker.isOpen('codex')).toBe(true)
})

test('malformed status answer records malformed outcome and stays a semantic failure', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const steps = await runReplay(replay, {
    agent: 'claude',
    ask: async () => ({ text: 'not a valid status response', callMs: 100 }),
  })
  expect(steps[0]!.calls[0]!.outcome).toBe('malformed')
  expect(steps[0]!.isOperationalFailure).toBeUndefined()
  const session = startSession(replay)
  const page = statusPage(session, 0)
  const graded = gradeStep({
    step: replay.steps[0]!,
    result: {
      index: 0,
      label: 'op fail',
      now: 0,
      session,
      page,
      text: pageText(page),
      facts: { ...replay.start.facts, changed: [] },
      calls: [],
      isStatusFailed: true,
      isOperationalFailure: true,
      readSetAt: null,
    },
    before: { overview: session.ledger.overview, facts: { ...replay.start.facts, changed: [] } },
  })
  expect(graded.filter(r => r.rule !== 'failure-shown').every(r => !r.isOpportunity && r.failures.length === 0)).toBe(
    true,
  )
})

test('collectStatusRecords preserves finished steps when judge throws and createStatusModelCall classifies slow outages', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const answers = [...GOOD_RUNS['long-turn']!]
  answers[1] = 'SET: s2 | working | reading the ranking code'
  const steps = await runReplay(replay, {
    agent: 'codex',
    ask: async (_p, _s, _k) => ({ text: answers.shift() ?? 'NO CHANGE', callMs: 100 }),
  })
  const graded = gradeReplay(replay, steps)
  const breaker = new HostCircuitBreaker(3)
  let judgeCalls = 0
  const collected = await collectStatusRecords({
    agent: 'codex',
    replay,
    steps,
    graded,
    isJudging: true,
    breaker,
    judge: async () => {
      judgeCalls++
      throw new Error("the judge gave no answer: You've hit your limit")
    },
  })
  expect(judgeCalls).toBe(1)
  expect(collected.error).toBeNull()
  expect(collected.records.length).toBe(steps.length)
  expect(collected.failed.some(f => f.includes('no-news-no-move'))).toBe(true)
  expect(collected.incompleteReason).toContain('judge failed')
  // A Claude judge quota throw must not trip Codex's breaker.
  expect(breaker.isOpen('codex')).toBe(false)
  // Slow outage in Status still records infraError + breaker failure instead of timeout.
  const slowBreaker = new HostCircuitBreaker(1)
  const slowAsk = createStatusModelCall({
    agent: 'claude',
    breaker: slowBreaker,
    budget: new CallBudget(10),
    statusCalls: { claude: 0, codex: 0, agy: 0 },
    statusCallsMax: 10,
    wait: async () => {},
    ask: async () => ({ text: null, callMs: 50_000, error: 'overloaded_error: api is overloaded' }),
  })
  const slowSteps = await runReplay({ ...replay, steps: [replay.steps[0]!] }, { agent: 'claude', ask: slowAsk })
  expect(slowSteps[0]!.calls[0]!.outcome).toBe('infraError')
  expect(slowBreaker.isOpen('claude')).toBe(true)
})

test('unreadable judge answer keeps rule failures (exit 1) while invalid judge evidence sets error (exit 2)', async () => {
  const replay = REPLAYS.find(r => r.name === 'long-turn')!
  const good = [...GOOD_RUNS['long-turn']!]
  const buildRun = async (agent: 'claude' | 'codex', run: number, planted: boolean) => {
    const answers = [...good]
    if (planted) answers[1] = 'SET: s2 | working | reading the ranking code'
    const steps = await runReplay(replay, {
      agent,
      ask: async () => ({ text: answers.shift() ?? 'UNCHANGED', callMs: 50 }),
    })
    const graded = gradeReplay(replay, steps)
    const collected = await collectStatusRecords({
      agent,
      replay,
      steps,
      graded,
      isJudging: true,
      breaker: new HostCircuitBreaker(3),
      judge: async () => ({ answer: 'Looks fine overall, no table.', verdicts: null, costUsd: 0.01 }),
    })
    return {
      agent,
      name: replay.name,
      run,
      error: collected.error,
      incompleteReason: collected.incompleteReason,
      steps: collected.records,
    }
  }
  const exitOf = (runs: Awaited<ReturnType<typeof buildRun>>[]) => {
    const cases = [{ replay, runs: runs.filter(r => !r.error) }]
    const isFailed = layerTests(cases, ['claude', 'codex'], true).some(isBlocking) || holdFailures(cases).length > 0
    const hasIncomplete = runs.some(r => r.error || r.incompleteReason)
    return statusExitCode({ stopped: null, isFailed, hasIncomplete })
  }
  // 6 runs with planted rule failure + unreadable judge answer -> rule failures preserved -> exit 1.
  const plantedRuns = await Promise.all([0, 1, 2, 3, 4, 5].map(n => buildRun(n < 3 ? 'claude' : 'codex', n % 3, true)))
  expect(plantedRuns.every(r => r.error === null && r.incompleteReason?.includes('unreadable judge answer'))).toBe(true)
  expect(exitOf(plantedRuns)).toBe(1)
  // 6 clean runs + unreadable judge answer -> incomplete -> exit 2.
  const cleanRuns = await Promise.all([0, 1, 2, 3, 4, 5].map(n => buildRun(n < 3 ? 'claude' : 'codex', n % 3, false)))
  expect(exitOf(cleanRuns)).toBe(2)
  // Unexpected judge evidence on a non-checkpoint step -> invalid -> sets error -> drops runs -> exit 2.
  const badEvidence = plantedRuns.map(r => {
    const tampered = r.steps.map((s, i) => (i === 1 ? { ...s, judge: { answer: 'x', verdicts: null } } : s))
    const issue = checkpointIssue(replay, tampered, true)
    expect(issue?.kind).toBe('invalid')
    expect(issue?.message).toContain('unexpected judge evidence')
    return { ...r, error: issue!.message, steps: tampered }
  })
  expect(exitOf(badEvidence)).toBe(2)
})
