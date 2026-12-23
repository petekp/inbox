/**
 * Zero-cost deterministic whole-procedure Monte Carlo verification for `--compare`.
 * Simulates Stage 1 + `selectConfirmCandidates` + fresh Stage 2 confirmation + `evaluateCompare` end-to-end so the
 * check fails if screening, confirmation, or verdict policy breaks.
 */
import { CONFIRM_RUNS, createPrng, evaluateCompare, selectConfirmCandidates, STAGE1_RUNS } from './compare-stats'
import type { CaseCounts } from './compare-stats'

const problems: string[] = []
const fail = (msg: string) => problems.push(msg)

type Spec = { suite: string; host: string; name: string; pc: number; pt: number }

function drawBinomial(rand: () => number, n: number, p: number): number {
  let k = 0
  for (let i = 0; i < n; i++) {
    if (rand() < p) k++
  }
  return k
}

function runWholeProcedure(
  rand: () => number,
  specs: readonly Spec[],
  trials: number,
  opts: { stage1Runs?: number; confirmRuns?: number; withConfirm?: boolean } = {},
) {
  const n = opts.stage1Runs ?? STAGE1_RUNS
  const m = opts.confirmRuns ?? CONFIRM_RUNS
  const withConfirm = opts.withConfirm ?? true
  let blocked = 0
  let reviewed = 0

  for (let t = 0; t < trials; t++) {
    const s1: CaseCounts[] = specs.map(c => ({
      suite: c.suite,
      host: c.host,
      name: c.name,
      candFails: drawBinomial(rand, n, c.pt),
      candN: n,
      ctrlFails: drawBinomial(rand, n, c.pc),
      ctrlN: n,
    }))
    const { confirm, overflow } = selectConfirmCandidates(s1)
    const unconfirmed = (withConfirm ? overflow : [...overflow, ...confirm]).map(c => ({ ...c, reason: 'unconfirmed' }))
    const confirmRuns = withConfirm
      ? confirm.map(f => {
          const spec = specs.find(x => x.suite === f.suite && x.host === f.host && x.name === f.name)
          return {
            ...f,
            candFails: drawBinomial(rand, m, spec ? spec.pt : 0),
            candN: m,
            ctrlFails: drawBinomial(rand, m, spec ? spec.pc : 0),
            ctrlN: m,
            targetRuns: m,
          }
        })
      : []
    const res = evaluateCompare({
      stage1Cases: s1,
      confirmRuns,
      unconfirmedFlags: unconfirmed,
      hasHoldRegression: false,
      hasIncomplete: false,
      budgetExhausted: false,
      stopped: null,
      strictReview: true,
    })
    if (res.verdict === 'block') blocked++
    else if (res.verdict === 'review') reviewed++
  }

  return { blockRate: blocked / trials, reviewRate: reviewed / trials }
}

const rand = createPrng(0x20261222)
const BLOCK_SIZES = [14, 14, 14, 12, 12, 12, 12, 6, 4, 3]
const makeTenBlocks = (rate: (i: number) => number): Spec[] =>
  BLOCK_SIZES.flatMap((k, b) =>
    Array.from({ length: k }, (_, i) => ({ suite: 's', host: `h${b}`, name: `c${i}`, pc: rate(i), pt: rate(i) })),
  )
const mixRate = (i: number) => 0.05 + (i % 4) * 0.08
const cleanRate = (i: number) => (i % 4 === 0 ? 0.1 : 0.01)

// 1. Whole-procedure single-case power at 0.05 -> 0.40 must be >= 80% with confirmation, and must drop below 80% without it.
{
  const single: Spec[] = [{ suite: 'model', host: 'claude', name: 'reg', pc: 0.05, pt: 0.4 }]
  const withConf = runWholeProcedure(rand, single, 3_000, { withConfirm: true })
  const withoutConf = runWholeProcedure(rand, single, 1_500, { withConfirm: false })
  if (withConf.blockRate < 0.8) {
    fail(`whole-procedure single-case power (0.05->0.40) was ${(withConf.blockRate * 100).toFixed(1)}% (< 80%)`)
  }
  if (withoutConf.blockRate >= 0.8) {
    fail(
      `whole-procedure single-case power stayed >= 80% (${(withoutConf.blockRate * 100).toFixed(1)}%) even with confirmation disabled`,
    )
  }
}

// 2. Whole-procedure 10-block FWER and null review rate across clean, 5%, and mixed 5-29% base rates.
{
  const nullClean = runWholeProcedure(rand, makeTenBlocks(cleanRate), 1_000)
  const nullFive = runWholeProcedure(
    rand,
    makeTenBlocks(() => 0.05),
    1_000,
  )
  const nullMix = runWholeProcedure(rand, makeTenBlocks(mixRate), 1_000)
  for (const [label, res] of [
    ['10-block clean', nullClean],
    ['10-block 5%', nullFive],
    ['10-block mixed 5-29%', nullMix],
  ] as const) {
    if (res.blockRate > 0.055) {
      fail(`${label} whole-procedure null false-block rate was ${(res.blockRate * 100).toFixed(2)}% (> 5.5%)`)
    }
  }
  if (nullClean.reviewRate > 0.05) {
    fail(`10-block clean null review rate was ${(nullClean.reviewRate * 100).toFixed(1)}% (> 5%)`)
  }
  if (nullFive.reviewRate > 0.05) {
    fail(`10-block 5% null review rate was ${(nullFive.reviewRate * 100).toFixed(1)}% (> 5%)`)
  }
  if (nullMix.reviewRate > 0.55) {
    fail(`10-block mixed null review rate was ${(nullMix.reviewRate * 100).toFixed(1)}% (> 55%)`)
  }
}

// 3. Multi-block single-case power (1 regressed case in 103) and broad 12-case regression power.
{
  const tenWithOne = makeTenBlocks(() => 0.05).map((c, i) => (i === 0 ? { ...c, pc: 0.05, pt: 0.4 } : c))
  const multi = runWholeProcedure(rand, tenWithOne, 1_000)
  if (multi.blockRate < 0.75) {
    fail(`10-block single-case power (5% others) was ${(multi.blockRate * 100).toFixed(1)}% (< 75%)`)
  }

  const broadSpecs: Spec[] = Array.from({ length: 12 }, (_, i) => ({
    suite: 'model',
    host: 'claude',
    name: `c${i}`,
    pc: 0.05,
    pt: 0.3,
  }))
  const broad = runWholeProcedure(rand, broadSpecs, 1_000)
  if (broad.blockRate < 0.9) {
    fail(`broad 12-case regression power (0.05->0.30) was ${(broad.blockRate * 100).toFixed(1)}% (< 90%)`)
  }

  // Mild broad regression (14 cases 0.05 -> 0.15): aggregate CMH blocks ~88%, while confirmation alone only ~14%.
  const mildBroadSpecs: Spec[] = Array.from({ length: 14 }, (_, i) => ({
    suite: 'model',
    host: 'claude',
    name: `m${i}`,
    pc: 0.05,
    pt: 0.15,
  }))
  const mildBroad = runWholeProcedure(rand, mildBroadSpecs, 1_000)
  if (mildBroad.blockRate < 0.75) {
    fail(
      `aggregate gate mild broad regression power (14 cases 0.05->0.15) was ${(mildBroad.blockRate * 100).toFixed(1)}% (< 75%)`,
    )
  }
}

// 4. Policy invariants: exhausted budget and saturated Status replays (>= 25% control fail) report review, never pass.
{
  const exhausted = evaluateCompare({
    stage1Cases: [{ suite: 'model', host: 'claude', name: 'c0', candFails: 4, candN: 18, ctrlFails: 0, ctrlN: 18 }],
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

  const saturated = evaluateCompare({
    stage1Cases: [
      { suite: 'status', host: 'claude', name: 'coordinator-day', candFails: 9, candN: 18, ctrlFails: 9, ctrlN: 18 },
    ],
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: false,
    hasIncomplete: false,
    budgetExhausted: false,
    stopped: null,
    strictReview: true,
  })
  if (saturated.verdict !== 'review' || saturated.exitCode !== 4 || saturated.unmeasurableCases.length !== 1) {
    fail(
      `saturated Status replay (50% control fail) produced ${saturated.verdict}/${saturated.exitCode}, expected review/4`,
    )
  }
}

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
