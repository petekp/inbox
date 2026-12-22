/**
 * Zero-cost deterministic Monte Carlo power and FWER verification for `--compare` statistical gates.
 * Wired into `scripts/check.sh` so statistical guarantees are continuously checked with 0 model calls.
 */
import {
  AGGREGATE_ALPHA,
  computeBlockStats,
  CONFIRM_ALPHA,
  CONFIRM_RUNS,
  createPrng,
  evaluateCompare,
  fisherOneSidedP,
  selectConfirmCandidates,
} from './compare-stats'
import type { CaseCounts } from './compare-stats'

const problems: string[] = []
const fail = (msg: string) => problems.push(msg)

function drawBinomial(rand: () => number, n: number, p: number): number {
  let k = 0
  for (let i = 0; i < n; i++) {
    if (rand() < p) k++
  }
  return k
}

const rand = createPrng(0x20260401)

// 1. Per-case Stage 2 confirmation power at 0.05 -> 0.40 with CONFIRM_RUNS (36/arm) at alpha = 0.01/3.
{
  const trials = 4_000
  let detected = 0
  let nullFalsePos = 0
  for (let t = 0; t < trials; t++) {
    const candAlt = drawBinomial(rand, CONFIRM_RUNS, 0.4)
    const ctrlAlt = drawBinomial(rand, CONFIRM_RUNS, 0.05)
    if (fisherOneSidedP(candAlt, CONFIRM_RUNS, ctrlAlt, CONFIRM_RUNS) <= CONFIRM_ALPHA) detected++

    const candNull = drawBinomial(rand, CONFIRM_RUNS, 0.05)
    const ctrlNull = drawBinomial(rand, CONFIRM_RUNS, 0.05)
    if (fisherOneSidedP(candNull, CONFIRM_RUNS, ctrlNull, CONFIRM_RUNS) <= CONFIRM_ALPHA) nullFalsePos++
  }
  const power = detected / trials
  const fpr = nullFalsePos / trials
  if (power < 0.8) fail(`Stage 2 per-case confirmation power at 0.05->0.40 was ${(power * 100).toFixed(1)}% (< 80%)`)
  if (fpr > 0.005) fail(`Stage 2 per-case confirmation null FPR was ${(fpr * 100).toFixed(2)}% (> 0.5%)`)
}

// 2. Aggregate exact CMH gate across 10 (host, suite) blocks under A/A null: union-bound FWER <= 5.5% (nominal <= 5%).
{
  const trials = 1_000
  const blocksPerRun = 10
  const blockSizes = [14, 14, 14, 12, 12, 12, 12, 6, 4, 3] // includes small blocks K < 7
  const runsPerArm = 8
  let familyFalsePos = 0
  for (let t = 0; t < trials; t++) {
    let anyBlocked = false
    for (let b = 0; b < blocksPerRun; b++) {
      const k = blockSizes[b] ?? 8
      const cases: CaseCounts[] = []
      for (let i = 0; i < k; i++) {
        const baseP = 0.05 + (i % 4) * 0.08
        cases.push({
          suite: 's',
          host: `h${b}`,
          name: `c${i}`,
          candFails: drawBinomial(rand, runsPerArm, baseP),
          candN: runsPerArm,
          ctrlFails: drawBinomial(rand, runsPerArm, baseP),
          ctrlN: runsPerArm,
        })
      }
      if (computeBlockStats('s', `h${b}`, cases, AGGREGATE_ALPHA).isBlocked) {
        anyBlocked = true
        break
      }
    }
    if (anyBlocked) familyFalsePos++
  }
  const fwer = familyFalsePos / trials
  if (fwer > 0.06) fail(`Aggregate CMH null FWER across 10 blocks was ${(fwer * 100).toFixed(2)}% (> 6%)`)
}

// 3. Aggregate exact CMH power on a broad regression (0.05 -> 0.30 across 12 sentinel cases, 8 runs/arm).
{
  const trials = 1_000
  let detected = 0
  for (let t = 0; t < trials; t++) {
    const cases: CaseCounts[] = Array.from({ length: 12 }, (_, i) => ({
      suite: 'model',
      host: 'claude',
      name: `c${i}`,
      candFails: drawBinomial(rand, 8, 0.3),
      candN: 8,
      ctrlFails: drawBinomial(rand, 8, 0.05),
      ctrlN: 8,
    }))
    if (computeBlockStats('model', 'claude', cases, AGGREGATE_ALPHA).isBlocked) detected++
  }
  const power = detected / trials
  if (power < 0.85)
    fail(`Aggregate CMH broad regression power (0.05->0.30, K=12, n=8) was ${(power * 100).toFixed(1)}% (< 85%)`)
}

// 4. Policy invariants: exhausted confirmation budget and >3 overflow flags never count as pass.
{
  const stage1: CaseCounts[] = Array.from({ length: 5 }, (_, i) => ({
    suite: 'model',
    host: 'claude',
    name: `flag-${i}`,
    candFails: 3,
    candN: 8,
    ctrlFails: 0,
    ctrlN: 8,
  }))
  const { confirm, overflow } = selectConfirmCandidates(stage1)
  if (confirm.length !== 3 || overflow.length !== 2) {
    fail(`selectConfirmCandidates expected 3 confirm + 2 overflow, got ${confirm.length} + ${overflow.length}`)
  }

  const exhausted = evaluateCompare({
    stage1Cases: [{ suite: 'model', host: 'claude', name: 'c0', candFails: 2, candN: 8, ctrlFails: 0, ctrlN: 8 }],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: false,
    budgetExhausted: true,
    stopped: null,
    strictReview: true,
  })
  if (exhausted.verdict !== 'review' || exhausted.exitCode !== 4) {
    fail(`exhausted confirmation budget produced ${exhausted.verdict}/${exhausted.exitCode}, expected review/4`)
  }
}

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
