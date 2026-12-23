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
  minBlockableConfirmRuns,
  minFlaggableStage1Runs,
  selectConfirmCandidates,
  STAGE1_RUNS,
  statusBlockExactP,
  stratifiedExactP,
} from '../evals/compare-stats'
import type { CaseCounts } from '../evals/compare-stats'
import { formatImpactSummary, selectCompareScope } from '../evals/impact-sentinels'
import {
  applyCalibrationAdmissions,
  CALIBRATION_RUNS,
  EMPTY_ADMISSIONS,
  evaluateReleaseGate,
  RELEASE_CRITICAL,
  RELEASE_RUNS,
  releaseThreshold,
  unadmittedEndpoints,
} from '../evals/release-critical'

test('fisherOneSidedP matches exact hypergeometric tail probabilities', () => {
  expect(fisherOneSidedP(0, 8, 0, 8)).toBe(1)
  expect(fisherOneSidedP(2, 8, 2, 8)).toBeGreaterThan(0.5)
  const extreme = fisherOneSidedP(8, 8, 0, 8)
  expect(Math.abs(extreme - 1 / 12870)).toBeLessThan(1e-9)
  const mid = fisherOneSidedP(4, 8, 0, 8)
  expect(Math.abs(mid - 70 / 1820)).toBeLessThan(1e-9)
  expect(fisherOneSidedP(20, CONFIRM_RUNS, 3, CONFIRM_RUNS)).toBeLessThan(CONFIRM_ALPHA)
})

test('stratifiedExactP matches Fisher for K=1 and remains exact for small blocks K < 7', () => {
  const single = [{ candFails: 4, candN: 8, ctrlFails: 0, ctrlN: 8 }]
  expect(Math.abs(stratifiedExactP(single) - fisherOneSidedP(4, 8, 0, 8))).toBeLessThan(1e-9)

  const smallBlock = [
    { candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
    { candFails: 3, candN: 8, ctrlFails: 0, ctrlN: 8 },
  ]
  const pSmall = stratifiedExactP(smallBlock)
  expect(Math.abs(pSmall - 0.001)).toBeLessThan(1e-9)
  expect(pSmall).toBeLessThan(AGGREGATE_ALPHA)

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

test('selectConfirmCandidates screens by Fisher p and excess fails and caps at top 3', () => {
  const n = STAGE1_RUNS
  const cases: CaseCounts[] = [
    { suite: 'model', host: 'claude', name: 'c0', candFails: 2, candN: n, ctrlFails: 0, ctrlN: n },
    { suite: 'model', host: 'claude', name: 'c1', candFails: 4, candN: n, ctrlFails: 0, ctrlN: n },
    { suite: 'model', host: 'claude', name: 'c2', candFails: 9, candN: n, ctrlFails: 0, ctrlN: n },
    { suite: 'model', host: 'claude', name: 'c3', candFails: 6, candN: n, ctrlFails: 0, ctrlN: n },
    { suite: 'model', host: 'claude', name: 'c4', candFails: 7, candN: n, ctrlFails: 1, ctrlN: n },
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
    candN: STAGE1_RUNS,
    ctrlFails: 0,
    ctrlN: STAGE1_RUNS,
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

  expect(minFlaggableStage1Runs()).toBe(3)
  expect(minBlockableConfirmRuns()).toBe(6)

  const confirmed = evaluateCompare({
    stage1Cases: [cleanCase],
    confirmRuns: [
      {
        suite: 'model',
        host: 'claude',
        name: 'c1',
        candFails: 20,
        candN: CONFIRM_RUNS,
        ctrlFails: 2,
        ctrlN: CONFIRM_RUNS,
        targetRuns: CONFIRM_RUNS,
      },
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

  const manyDiff = selectCompareScope({
    suite: 'model',
    agent: 'claude',
    allNames: all,
    impactedNames: all,
    directCaseEdits: [],
    differingTextNames: all.slice(0, 20),
    reasons: ['20 differing prompts'],
    sentinels,
    cap: 6,
    seed: 42,
  })
  expect(manyDiff.selected.length).toBe(6)
  expect(sentinels.every(s => manyDiff.selected.includes(s))).toBe(true)
  expect(manyDiff.omittedDiffering.length).toBe(14)
})

test('evaluateReleaseGate blocks at 5/12 with union FWER <= 5% and enforces calibration admission', () => {
  const th = releaseThreshold(RELEASE_RUNS, 0.1, RELEASE_CRITICAL.length)
  expect(th.blocksAt).toBe(5)
  expect(th.actualAlpha * RELEASE_CRITICAL.length).toBeLessThanOrEqual(0.05)

  const clean = evaluateReleaseGate({
    counts: RELEASE_CRITICAL.map(endpoint => ({ endpoint, graded: RELEASE_RUNS, failed: 1, ungraded: 0 })),
    targetRuns: RELEASE_RUNS,
    stopped: null,
  })
  expect(clean.verdict).toBe('pass')
  expect(clean.exitCode).toBe(0)

  const blocked = evaluateReleaseGate({
    counts: RELEASE_CRITICAL.map((endpoint, i) => ({
      endpoint,
      graded: RELEASE_RUNS,
      failed: i === 0 ? 5 : 0,
      ungraded: 0,
    })),
    targetRuns: RELEASE_RUNS,
    stopped: null,
  })
  expect(blocked.verdict).toBe('block')
  expect(blocked.exitCode).toBe(1)

  const calReject = evaluateReleaseGate({
    counts: RELEASE_CRITICAL.map((endpoint, i) => ({
      endpoint,
      graded: CALIBRATION_RUNS,
      failed: i === 0 ? 3 : 1,
      ungraded: 0,
    })),
    targetRuns: CALIBRATION_RUNS,
    stopped: null,
    calibrate: true,
  })
  expect(calReject.verdict).toBe('block')
  expect(calReject.endpoints[0]?.isAdmitted).toBe(false)
  expect(calReject.endpoints[1]?.isAdmitted).toBe(true)

  const partial = evaluateReleaseGate({
    counts: RELEASE_CRITICAL.slice(0, 6).map(endpoint => ({
      endpoint,
      graded: RELEASE_RUNS,
      failed: 0,
      ungraded: 0,
    })),
    targetRuns: RELEASE_RUNS,
    stopped: null,
  })
  expect(partial.verdict).toBe('partial pass')
  expect(partial.omitted.length).toBe(4)

  const hashes = Object.fromEntries(RELEASE_CRITICAL.map(ep => [ep.id, `hash-${ep.id}`]))
  expect(unadmittedEndpoints(RELEASE_CRITICAL, EMPTY_ADMISSIONS, hashes).length).toBe(RELEASE_CRITICAL.length)
  const { next, admitted, rejected } = applyCalibrationAdmissions(EMPTY_ADMISSIONS, calReject.endpoints, {
    receipt: 'r.json',
    commit: 'abc',
    date: '2026-12-22',
    inputHashes: hashes,
  })
  expect(admitted.length).toBe(9)
  expect(rejected.length).toBe(1)
  expect(unadmittedEndpoints(RELEASE_CRITICAL, next, hashes).map(u => u.id)).toEqual([RELEASE_CRITICAL[0]?.id])
  const emptyEntry = { ...next, admitted: { ...next.admitted, [RELEASE_CRITICAL[1]?.id ?? '']: {} as never } }
  expect(unadmittedEndpoints(RELEASE_CRITICAL.slice(1, 2), emptyEntry, hashes).length).toBe(1)
  const changedHash = { ...hashes, [RELEASE_CRITICAL[1]?.id ?? '']: 'different-hash' }
  expect(unadmittedEndpoints(RELEASE_CRITICAL.slice(1, 2), next, changedHash).length).toBe(1)
})

test('statusBlockExactP preserves within-run correlation and matches Fisher for binary scores', () => {
  const binaryP = statusBlockExactP([{ candScores: [1, 1, 1, 1, 0, 0, 0, 0], ctrlScores: [0, 0, 0, 0, 0, 0, 0, 0] }])
  expect(Math.abs(binaryP - fisherOneSidedP(4, 8, 0, 8))).toBeLessThan(1e-9)

  const correlatedP = statusBlockExactP([
    {
      candScores: [10, ...new Array<number>(17).fill(0)],
      ctrlScores: new Array<number>(18).fill(0),
    },
  ])
  expect(Math.abs(correlatedP - 0.5)).toBeLessThan(1e-9)
})

test('selectCompareScope runs fixed sentinels and direct edits for shared-text edits without forcing review', () => {
  const all = Array.from({ length: 30 }, (_, i) => `case-${i}`)
  const sentinels = ['case-1', 'case-5', 'case-10']
  const shared = selectCompareScope({
    suite: 'model',
    agent: 'claude',
    allNames: all,
    impactedNames: all,
    directCaseEdits: ['case-22'],
    differingTextNames: [],
    isSharedTextEdit: true,
    reasons: ['systemText changed'],
    sentinels,
    cap: 16,
  })
  expect(shared.isSentinelsOnly).toBe(true)
  expect(shared.selected).toEqual(['case-1', 'case-5', 'case-10', 'case-22'])
  expect(shared.deferred.length).toBe(26)
  expect(shared.omittedDiffering).toEqual([])
  expect(formatImpactSummary([shared])[0]).toContain('26 deferred')

  const sharedWithExplicit = selectCompareScope({
    suite: 'model',
    agent: 'claude',
    allNames: all,
    impactedNames: all,
    directCaseEdits: [],
    differingTextNames: [],
    isSharedTextEdit: true,
    explicitNames: ['case-22'],
    reasons: ['systemText changed'],
    sentinels,
    cap: 16,
  })
  expect(sharedWithExplicit.isSentinelsOnly).toBe(true)
  expect(sharedWithExplicit.selected).toEqual(['case-1', 'case-5', 'case-10', 'case-22'])
  expect(sharedWithExplicit.deferred.length).toBe(26)

  const sharedPlusBroadPrompt = selectCompareScope({
    suite: 'model',
    agent: 'claude',
    allNames: all,
    impactedNames: all,
    directCaseEdits: [],
    differingTextNames: all,
    isSharedTextEdit: true,
    reasons: ['systemText changed', '30 differing prompt/input(s)'],
    sentinels,
    cap: 6,
  })
  expect(sharedPlusBroadPrompt.isSentinelsOnly).toBe(false)
  expect(sharedPlusBroadPrompt.omittedDiffering.length).toBe(24)

  const sharedPlusNarrowPrompt = selectCompareScope({
    suite: 'status',
    agent: 'claude',
    allNames: all,
    impactedNames: all,
    directCaseEdits: [],
    differingTextNames: ['case-19'],
    isSharedTextEdit: true,
    reasons: ['STATUS_SYSTEM changed', '1 differing replay prompt(s)'],
    sentinels,
    cap: 16,
  })
  expect(sharedPlusNarrowPrompt.isSentinelsOnly).toBe(true)
  expect(sharedPlusNarrowPrompt.selected).toEqual(['case-1', 'case-5', 'case-10', 'case-19'])
  expect(sharedPlusNarrowPrompt.deferred.length).toBe(26)
})
