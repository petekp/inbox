import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  AGGREGATE_ALPHA,
  computeBlockStats,
  CONFIRM_ALPHA,
  CONFIRM_RUNS,
  evaluateCompare,
  fisherOneSidedP,
  interleaveArmPlan,
  selectConfirmCandidates,
  stratifiedExactP,
} from '../evals/compare-stats'
import type { CaseCounts } from '../evals/compare-stats'
import { formatImpactSummary, selectCompareScope } from '../evals/impact-sentinels'

test('fisherOneSidedP matches exact hypergeometric tail probabilities', () => {
  // Identical counts have high p-value; extreme candidate failures have tiny p-value.
  expect(fisherOneSidedP(0, 8, 0, 8)).toBe(1)
  expect(fisherOneSidedP(2, 8, 2, 8)).toBeGreaterThan(0.5)
  // 8/8 fails vs 0/8 fails: 1 / C(16, 8) = 1 / 12870 ~= 0.0000777
  const extreme = fisherOneSidedP(8, 8, 0, 8)
  expect(Math.abs(extreme - 1 / 12870)).toBeLessThan(1e-9)
  // 4/8 fails vs 0/8 fails: C(8,4)/C(16,4) = 70 / 1820 = 1/26 ~= 0.0384615
  const mid = fisherOneSidedP(4, 8, 0, 8)
  expect(Math.abs(mid - 70 / 1820)).toBeLessThan(1e-9)
  // 14/36 vs 2/36 is below Bonferroni confirm alpha (0.01/3 ~= 0.00333)
  expect(fisherOneSidedP(14, CONFIRM_RUNS, 2, CONFIRM_RUNS)).toBeLessThan(CONFIRM_ALPHA)
})

test('stratifiedExactP matches Fisher for K=1 and remains exact for small blocks K < 7', () => {
  const single = [{ candFails: 4, candN: 8, ctrlFails: 0, ctrlN: 8 }]
  expect(Math.abs(stratifiedExactP(single) - fisherOneSidedP(4, 8, 0, 8))).toBeLessThan(1e-9)

  // K = 3 small block where every stratum has 3/8 cand fails vs 0/8 ctrl fails.
  const smallBlock = [
    { candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
  ]
  const pSmall = stratifiedExactP(smallBlock)
  // Exact: (C(8,3)/C(16,3))^3 = (56/560)^3 = 0.001
  expect(Math.abs(pSmall - 0.001)).toBeLessThan(1e-9)
  expect(pSmall).toBeLessThan(AGGREGATE_ALPHA)

  // Balanced block with zero net excess does not trigger.
  const balanced = [
    { candFails: 2, candN: 8, ctrlFails: 2, ctrlN: 8 },
    { candFails: 1, candN: 8, ctrlFails: 1, ctrlN: 8 },
    { candFails: 0, candN: 8, ctrlFails: 0, ctrlN: 8 },
  ]
  expect(stratifiedExactP(balanced)).toBeGreaterThan(0.5)
})

test('interleaveArmPlan schedules exact arm counts per item deterministically', () => {
  const plan1 = interleaveArmPlan(['a', 'b'], 4, 12345)
  const plan2 = interleaveArmPlan(['a', 'b'], 4, 12345)
  expect(plan1).toEqual(plan2)
  expect(plan1.length).toBe(16)
  for (const item of ['a', 'b']) {
    const mine = plan1.filter(t => t.item === item)
    expect(mine.filter(t => t.arm === 'candidate').map(t => t.armRun)).toEqual([0, 1, 2, 3])
    expect(mine.filter(t => t.arm === 'control').map(t => t.armRun)).toEqual([0, 1, 2, 3])
  }
})

test('selectConfirmCandidates ranks excess failures and caps at top 3 with overflow', () => {
  const cases: CaseCounts[] = [
    { suite: 'model', host: 'claude', name: 'c0', candFails: 1, candN: 8, ctrlFails: 0, ctrlN: 8 }, // excess 1 -> not flagged
    { suite: 'model', host: 'claude', name: 'c1', candFails: 2, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { suite: 'model', host: 'claude', name: 'c2', candFails: 5, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { suite: 'model', host: 'claude', name: 'c3', candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { suite: 'model', host: 'claude', name: 'c4', candFails: 4, candN: 8, ctrlFails: 1, ctrlN: 8 },
  ]
  const { confirm, overflow } = selectConfirmCandidates(cases)
  expect(confirm.map(c => c.name)).toEqual(['c2', 'c3', 'c4'])
  expect(overflow.map(c => c.name)).toEqual(['c1'])
})

test('evaluateCompare enforces block, review, strict-review, incomplete, and stopped policies', () => {
  const cleanCase: CaseCounts = {
    suite: 'model',
    host: 'claude',
    name: 'c1',
    candFails: 0,
    candN: 8,
    ctrlFails: 0,
    ctrlN: 8,
  }

  const pass = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: false,
    budgetExhausted: false,
    stopped: null,
    strictReview: false,
  })
  expect(pass.verdict).toBe('pass')
  expect(pass.exitCode).toBe(0)

  // Exhausted confirmation budget NEVER counts as pass: advisory review (0) or strict review (4).
  const reviewAdvisory = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: false,
    budgetExhausted: true,
    stopped: null,
    strictReview: false,
  })
  expect(reviewAdvisory.verdict).toBe('review')
  expect(reviewAdvisory.exitCode).toBe(0)

  const reviewStrict = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: false,
    budgetExhausted: true,
    stopped: null,
    strictReview: true,
  })
  expect(reviewStrict.verdict).toBe('review')
  expect(reviewStrict.exitCode).toBe(4)

  // Fresh Stage 2 confirmation blocks at alpha = 0.01/3.
  const confirmed = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [
      { suite: 'model', host: 'claude', name: 'c1', candFails: 16, candN: 36, ctrlFails: 2, ctrlN: 36, targetRuns: 36 },
    ],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: false,
    budgetExhausted: false,
    stopped: null,
    strictReview: false,
  })
  expect(confirmed.verdict).toBe('block')
  expect(confirmed.exitCode).toBe(1)

  // Deterministic Status code hold regression blocks even when Stage 1 counts look clean.
  const holdBlock = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: true,
    hasIncomplete: false,
    budgetExhausted: false,
    stopped: null,
    strictReview: false,
  })
  expect(holdBlock.verdict).toBe('block')
  expect(holdBlock.exitCode).toBe(1)

  // Incomplete Stage 1 exits 2; stopped takes precedence with exit 3.
  const incomplete = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: true,
    budgetExhausted: false,
    stopped: null,
    strictReview: false,
  })
  expect(incomplete.verdict).toBe('incomplete')
  expect(incomplete.exitCode).toBe(2)

  const stopped = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: true,
    hasIncomplete: true,
    budgetExhausted: true,
    stopped: 'isolation violation',
    strictReview: true,
  })
  expect(stopped.verdict).toBe('stopped')
  expect(stopped.exitCode).toBe(3)
})

test('computeBlockStats flags aggregate regression at alpha = 0.005', () => {
  const cases: CaseCounts[] = Array.from({ length: 10 }, (_, i) => ({
    suite: 'model',
    host: 'claude',
    name: `c${i}`,
    candFails: 3,
    candN: 8,
    ctrlFails: 0,
    ctrlN: 8,
  }))
  const stats = computeBlockStats('model', 'claude', cases)
  expect(stats.isBlocked).toBe(true)
  expect(stats.exactP).toBeLessThan(AGGREGATE_ALPHA)
  expect(stats.excessFails).toBeGreaterThan(10)
})

test('selectCompareScope caps broad impact to sentinels plus direct edits and reports omitted coverage', () => {
  const all = Array.from({ length: 30 }, (_, i) => `case-${i}`)
  const sentinels = ['case-1', 'case-5', 'case-10']
  const broad = selectCompareScope({
    suite: 'model',
    agent: 'claude',
    allNames: all,
    impactedNames: all,
    directCaseEdits: ['case-22'],
    reasons: ['systemText changed'],
    sentinels,
    cap: 16,
  })
  expect(broad.wasCapped).toBe(true)
  expect(broad.selected).toEqual(['case-1', 'case-5', 'case-10', 'case-22'])
  expect(broad.omitted.length).toBe(26)
  const lines = formatImpactSummary([broad])
  expect(lines[0]).toContain('30 of 30 impacted')
  expect(lines[0]).toContain('26 impacted case(s) omitted by cap')

  // Narrow impact runs all impacted cases with zero omission.
  const narrow = selectCompareScope({
    suite: 'model',
    agent: 'claude',
    allNames: all,
    impactedNames: ['case-2', 'case-7'],
    directCaseEdits: ['case-2'],
    reasons: ['1 case JSON edit(s)'],
    sentinels,
    cap: 16,
  })
  expect(narrow.wasCapped).toBe(false)
  expect(narrow.selected).toEqual(['case-2', 'case-7'])
  expect(narrow.omitted).toEqual([])
})
