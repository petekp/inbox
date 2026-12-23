/**
 * Statistical engine for contemporary interleaved A/B `--compare` runs.
 * Kept `node:`-free so unit tests and zero-cost power simulations share one implementation.
 *
 * Whole-procedure defaults (verified in `evals/check-compare-power.ts`):
 * - Stage 1: `18` interleaved runs/arm per selected case, screening candidates at `excessFails >= 2` and one-sided
 *   Fisher `p <= 0.10` (ranked by `p` ascending, then excess fails descending).
 * - Aggregate gate: exact stratified permutation / Cochran-Mantel-Haenszel discrete hypergeometric convolution per
 *   `(host, suite)` block at `alpha = 0.005` (exact even for small blocks `K < 7`).
 * - Stage 2: top-3 flagged cases run `52` fresh interleaved trials/arm (never pooled with Stage 1) at one-sided exact
 *   Fisher `alpha = 0.01 / 3` -> 81.8% single-case whole-procedure power at `0.05 -> 0.40`, <= 5% 10-block FWER, and
 *   0.0% / 0.1%-0.2% null review rate on 1-block / 10-clean-block runs.
 */

export const STAGE1_RUNS = 18
export const AGGREGATE_ALPHA = 0.005
export const CONFIRM_ALPHA = 0.01 / 3
export const CONFIRM_RUNS = 52
export const MAX_CONFIRM_CASES = 3
const SCREEN_ALPHA = 0.1
const FLAG_EXCESS_FAILS = 2

export type Arm = 'candidate' | 'control'

export type CaseCounts = {
  suite: string
  host: string
  name: string
  candFails: number
  candN: number
  ctrlFails: number
  ctrlN: number
}

export type StatusReplayRuns = {
  suite: 'status'
  host: string
  replay: string
  candScores: number[]
  ctrlScores: number[]
}

type BlockStats = {
  suite: string
  host: string
  cases: number
  informativeStrata: number
  candFails: number
  candN: number
  ctrlFails: number
  ctrlN: number
  expectedCandFails: number
  excessFails: number
  exactP: number
  isBlocked: boolean
}

type ConfirmResult = CaseCounts & {
  exactP: number
  isConfirmed: boolean
  isComplete: boolean
  note?: string
}

export type ReviewFlag = {
  suite: string
  host: string
  name: string
  candFails: number
  candN: number
  ctrlFails: number
  ctrlN: number
  reason: string
}

type CompareVerdict = 'pass' | 'review' | 'block' | 'incomplete' | 'stopped'

type CompareSummary = {
  verdict: CompareVerdict
  exitCode: 0 | 1 | 2 | 3 | 4
  blocks: BlockStats[]
  aggregateBlocks: BlockStats[]
  confirmations: ConfirmResult[]
  confirmedBlocks: ConfirmResult[]
  reviewFlags: ReviewFlag[]
  hasHoldRegression: boolean
  budgetExhausted: boolean
}

const LOG_FACT: number[] = [0]

function logFactorial(n: number): number {
  for (let i = LOG_FACT.length; i <= n; i++) {
    LOG_FACT.push((LOG_FACT[i - 1] ?? 0) + Math.log(i))
  }
  return LOG_FACT[n] ?? 0
}

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity
  return logFactorial(n) - logFactorial(k) - logFactorial(n - k)
}

function hypergeomPmf(k: number, candN: number, ctrlN: number, totalFails: number): number {
  const total = candN + ctrlN
  const lo = Math.max(0, totalFails - ctrlN)
  const hi = Math.min(candN, totalFails)
  if (k < lo || k > hi) return 0
  return Math.exp(logChoose(candN, k) + logChoose(ctrlN, totalFails - k) - logChoose(total, totalFails))
}

/**
 * Exact one-sided Fisher p-value testing `H1: p_candidate > p_control` (candidate has a higher failure rate).
 * Conditioning on marginal failure count `m = candFails + ctrlFails`, returns `P(X >= candFails | H0)`.
 */
export function fisherOneSidedP(candFails: number, candN: number, ctrlFails: number, ctrlN: number): number {
  if (candN <= 0 || ctrlN <= 0) return 1
  if (candFails <= 0) return 1
  const m = candFails + ctrlFails
  const hi = Math.min(candN, m)
  if (candFails > hi) return 0
  let p = 0
  for (let k = candFails; k <= hi; k++) {
    p += hypergeomPmf(k, candN, ctrlN, m)
  }
  return Math.min(1, Math.max(0, p))
}

/**
 * Exact stratified permutation / Cochran-Mantel-Haenszel one-sided p-value for `H1: common OR > 1` (candidate fails
 * more than control across strata). Computes the exact null distribution of `T = sum_i candFails_i` by discrete
 * convolution of the independent stratum hypergeometric PMFs.
 */
export function stratifiedExactP(
  strata: readonly Pick<CaseCounts, 'candFails' | 'candN' | 'ctrlFails' | 'ctrlN'>[],
): number {
  let observed = 0
  let dist: number[] = [1]
  let offset = 0

  for (const s of strata) {
    if (s.candN <= 0 || s.ctrlN <= 0) continue
    observed += s.candFails
    const m = s.candFails + s.ctrlFails
    const lo = Math.max(0, m - s.ctrlN)
    const hi = Math.min(s.candN, m)
    if (lo === hi) {
      offset += lo
      continue
    }
    const len = hi - lo + 1
    const pmf = new Array<number>(len)
    let pmfSum = 0
    for (let i = 0; i < len; i++) {
      const v = hypergeomPmf(lo + i, s.candN, s.ctrlN, m)
      pmf[i] = v
      pmfSum += v
    }
    if (pmfSum > 0) {
      for (let i = 0; i < len; i++) pmf[i] = (pmf[i] ?? 0) / pmfSum
    }
    const next = new Array<number>(dist.length + len - 1).fill(0)
    for (let i = 0; i < dist.length; i++) {
      const di = dist[i] ?? 0
      if (di === 0) continue
      for (let j = 0; j < len; j++) {
        next[i + j] = (next[i + j] ?? 0) + di * (pmf[j] ?? 0)
      }
    }
    dist = next
    offset += lo
  }

  let tail = 0
  for (let i = 0; i < dist.length; i++) {
    if (offset + i >= observed) tail += dist[i] ?? 0
  }
  return Math.min(1, Math.max(0, tail))
}

function convolvePmf(dist: number[], pmf: readonly number[]): number[] {
  const next = new Array<number>(dist.length + pmf.length - 1).fill(0)
  for (let i = 0; i < dist.length; i++) {
    const di = dist[i] ?? 0
    if (di === 0) continue
    for (let j = 0; j < pmf.length; j++) {
      next[i + j] = (next[i + j] ?? 0) + di * (pmf[j] ?? 0)
    }
  }
  return next
}

/** Exact PMF of the sum of `k` elements drawn without replacement from non-negative integer `scores`. */
function subsetSumPmf(scores: readonly number[], k: number): number[] | null {
  const n = scores.length
  const totalSum = scores.reduce((a, b) => a + b, 0)
  if (totalSum === 0 || k <= 0 || k >= n) return [1]
  const kEff = Math.min(k, n - k)
  if (kEff * totalSum > 200_000) return null

  const dp: Float64Array[] = Array.from({ length: kEff + 1 }, () => new Float64Array(totalSum + 1))
  const row0 = dp[0]
  if (row0) row0[0] = 1
  let curMax = 0

  for (let idx = 0; idx < n; idx++) {
    const val = scores[idx] ?? 0
    const hiJ = Math.min(idx + 1, kEff)
    let maxEntry = 0
    for (let j = hiJ; j >= 1; j--) {
      const dst = dp[j]
      const src = dp[j - 1]
      if (!dst || !src) continue
      for (let s = curMax; s >= 0; s--) {
        const v = src[s] ?? 0
        if (v === 0) continue
        const nextVal = (dst[s + val] ?? 0) + v
        dst[s + val] = nextVal
        if (nextVal > maxEntry) maxEntry = nextVal
      }
    }
    curMax += val
    if (maxEntry > 1e150) {
      for (const row of dp) {
        for (let s = 0; s <= curMax; s++) row[s] = (row[s] ?? 0) * 1e-100
      }
    }
  }

  const finalRow = dp[kEff]
  if (!finalRow) return [1]
  let totalWeight = 0
  for (let s = 0; s <= totalSum; s++) totalWeight += finalRow[s] ?? 0
  if (totalWeight <= 0) return [1]
  const pmf = new Array<number>(totalSum + 1)
  if (kEff === k) {
    for (let s = 0; s <= totalSum; s++) pmf[s] = (finalRow[s] ?? 0) / totalWeight
  } else {
    for (let s = 0; s <= totalSum; s++) pmf[totalSum - s] = (finalRow[s] ?? 0) / totalWeight
  }
  return pmf
}

/**
 * Whole-run within-replay permutation one-sided p-value for a Status `(host, status)` block.
 * Shuffles whole runs (carrying all their correlated rule-step failures together) between candidate and control arms
 * within each replay, computing the exact distribution via discrete convolution (falling back to 10,000 deterministic
 * permutations only if a single replay's DP table would exceed 200,000 cells).
 */
export function statusBlockExactP(replays: readonly Pick<StatusReplayRuns, 'candScores' | 'ctrlScores'>[]): number {
  let observed = 0
  let dist: number[] = [1]
  let offset = 0
  let useMcFallback = false

  for (const r of replays) {
    const k = r.candScores.length
    const m = r.ctrlScores.length
    if (k <= 0 || m <= 0) continue
    for (const s of r.candScores) observed += s
    const all = [...r.candScores, ...r.ctrlScores]
    const minScore = Math.min(...all)
    const shifted = all.map(s => s - minScore)
    const maxScore = Math.max(...shifted)
    if (maxScore === 0) {
      offset += k * minScore
      continue
    }
    const pmf = subsetSumPmf(shifted, k)
    if (pmf === null) {
      useMcFallback = true
      break
    }
    dist = convolvePmf(dist, pmf)
    offset += k * minScore
  }

  if (!useMcFallback) {
    let tail = 0
    for (let i = 0; i < dist.length; i++) {
      if (offset + i >= observed) tail += dist[i] ?? 0
    }
    return Math.min(1, Math.max(0, tail))
  }

  const rand = createPrng(0x57a7051)
  const perms = 10_000
  const pools = replays
    .filter(r => r.candScores.length > 0 && r.ctrlScores.length > 0)
    .map(r => ({ k: r.candScores.length, all: [...r.candScores, ...r.ctrlScores] }))
  const obs = replays
    .filter(r => r.candScores.length > 0 && r.ctrlScores.length > 0)
    .reduce((sum, r) => sum + r.candScores.reduce((a, b) => a + b, 0), 0)
  let ge = 0
  for (let b = 0; b < perms; b++) {
    let sim = 0
    for (const p of pools) {
      const arr = [...p.all]
      for (let i = 0; i < p.k; i++) {
        const j = i + Math.floor(rand() * (arr.length - i))
        const tmp = arr[i] ?? 0
        arr[i] = arr[j] ?? 0
        arr[j] = tmp
        sim += arr[i] ?? 0
      }
    }
    if (sim >= obs) ge++
  }
  return (1 + ge) / (perms + 1)
}

/** Computes whole-run permutation block statistics for one `(status, host)` block. */
function computeStatusBlockStats(
  host: string,
  cases: readonly CaseCounts[],
  runs: readonly StatusReplayRuns[],
  alpha = AGGREGATE_ALPHA,
): BlockStats {
  let candFails = 0
  let ctrlFails = 0
  let expectedCandFails = 0
  let informativeStrata = 0

  for (const r of runs) {
    const k = r.candScores.length
    const m = r.ctrlScores.length
    if (k <= 0 || m <= 0) continue
    const cf = r.candScores.reduce((a, b) => a + b, 0)
    const kf = r.ctrlScores.reduce((a, b) => a + b, 0)
    candFails += cf
    ctrlFails += kf
    expectedCandFails += (k * (cf + kf)) / (k + m)
    const all = [...r.candScores, ...r.ctrlScores]
    if (Math.min(...all) < Math.max(...all)) informativeStrata++
  }

  let candN = 0
  let ctrlN = 0
  for (const c of cases) {
    if (c.candN <= 0 || c.ctrlN <= 0) continue
    candN += c.candN
    ctrlN += c.ctrlN
  }

  const exactP = informativeStrata === 0 ? 1 : statusBlockExactP(runs)
  return {
    suite: 'status',
    host,
    cases: cases.length,
    informativeStrata,
    candFails,
    candN,
    ctrlFails,
    ctrlN,
    expectedCandFails,
    excessFails: candFails - expectedCandFails,
    exactP,
    isBlocked: informativeStrata > 0 && exactP <= alpha,
  }
}

/** Computes exact stratified CMH block statistics for one `(host, suite)` block. */
export function computeBlockStats(
  suite: string,
  host: string,
  cases: readonly CaseCounts[],
  alpha = AGGREGATE_ALPHA,
): BlockStats {
  let candFails = 0
  let candN = 0
  let ctrlFails = 0
  let ctrlN = 0
  let expectedCandFails = 0
  let informativeStrata = 0

  for (const c of cases) {
    if (c.candN <= 0 || c.ctrlN <= 0) continue
    candFails += c.candFails
    candN += c.candN
    ctrlFails += c.ctrlFails
    ctrlN += c.ctrlN
    const m = c.candFails + c.ctrlFails
    const n = c.candN + c.ctrlN
    expectedCandFails += (c.candN * m) / n
    if (m > 0 && m < n) informativeStrata++
  }

  const exactP = informativeStrata === 0 ? 1 : stratifiedExactP(cases)
  return {
    suite,
    host,
    cases: cases.length,
    informativeStrata,
    candFails,
    candN,
    ctrlFails,
    ctrlN,
    expectedCandFails,
    excessFails: candFails - expectedCandFails,
    exactP,
    isBlocked: informativeStrata > 0 && exactP <= alpha,
  }
}

/** Smallest Stage 1 runs/arm where a total 0% -> 100% single-case regression can be flagged. */
export function minFlaggableStage1Runs(minExcess = FLAG_EXCESS_FAILS, screenAlpha = SCREEN_ALPHA): number {
  for (let n = Math.max(1, minExcess); n <= 100; n++) {
    if (fisherOneSidedP(n, n, 0, n) <= screenAlpha) return n
  }
  return 100
}

/** Smallest Stage 2 runs/arm where a total 0% -> 100% single-case regression can confirm at `confirmAlpha`. */
export function minBlockableConfirmRuns(confirmAlpha = CONFIRM_ALPHA): number {
  for (let m = 1; m <= 100; m++) {
    if (fisherOneSidedP(m, m, 0, m) <= confirmAlpha) return m
  }
  return 100
}

/** Mulberry32 deterministic PRNG for reproducible trial interleaving and power simulations. */
export function createPrng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type InterleavedTrial<T> = { item: T; arm: Arm; armRun: number }

/**
 * Builds an interleaved schedule within each item block (`runsPerArm` candidate + `runsPerArm` control trials
 * shuffled together via Fisher-Yates) so transient provider drift hits both arms equally.
 */
export function interleaveArmPlan<T>(items: readonly T[], runsPerArm: number, seed: number): InterleavedTrial<T>[] {
  const rand = createPrng(seed)
  const plan: InterleavedTrial<T>[] = []
  for (const item of items) {
    const block: Arm[] = [
      ...new Array<Arm>(runsPerArm).fill('candidate'),
      ...new Array<Arm>(runsPerArm).fill('control'),
    ]
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      const tmp = block[i]
      const swap = block[j]
      if (tmp !== undefined && swap !== undefined) {
        block[i] = swap
        block[j] = tmp
      }
    }
    let candRun = 0
    let ctrlRun = 0
    for (const arm of block) {
      const armRun = arm === 'candidate' ? candRun++ : ctrlRun++
      plan.push({ item, arm, armRun })
    }
  }
  return plan
}

/**
 * Selects up to `maxConfirm` flagged cases (`excessFails >= FLAG_EXCESS_FAILS`, higher candidate failure rate, and
 * Stage 1 one-sided Fisher `p <= screenAlpha`) for fresh Stage 2 confirmation, ranked by `p` ascending then excess
 * fails descending. Remaining flagged cases become `overflow` review flags. Saturated Status replays are skipped.
 */
export function selectConfirmCandidates(
  cases: readonly CaseCounts[],
  maxConfirm = MAX_CONFIRM_CASES,
  minExcess = FLAG_EXCESS_FAILS,
  screenAlpha = SCREEN_ALPHA,
): { confirm: CaseCounts[]; overflow: CaseCounts[] } {
  const flagged = cases.filter(
    c =>
      c.candN > 0 &&
      c.ctrlN > 0 &&
      c.candFails - c.ctrlFails >= minExcess &&
      c.candFails / c.candN > c.ctrlFails / c.ctrlN &&
      fisherOneSidedP(c.candFails, c.candN, c.ctrlFails, c.ctrlN) <= screenAlpha,
  )
  const ranked = [...flagged].sort((a, b) => {
    const pA = fisherOneSidedP(a.candFails, a.candN, a.ctrlFails, a.ctrlN)
    const pB = fisherOneSidedP(b.candFails, b.candN, b.ctrlFails, b.ctrlN)
    if (pA !== pB) return pA - pB
    const diffA = a.candFails - a.ctrlFails
    const diffB = b.candFails - b.ctrlFails
    if (diffB !== diffA) return diffB - diffA
    if (a.suite !== b.suite) return a.suite.localeCompare(b.suite)
    if (a.host !== b.host) return a.host.localeCompare(b.host)
    return a.name.localeCompare(b.name)
  })
  return { confirm: ranked.slice(0, maxConfirm), overflow: ranked.slice(maxConfirm) }
}

type EvaluateCompareInput = {
  stage1Cases: readonly CaseCounts[]
  /** Per-replay whole-run failure counts for Status blocks (preserves within-run correlation across rules/steps). */
  statusRuns?: readonly StatusReplayRuns[]
  /** Fresh Stage 2 confirmation runs ONLY (never pooled with Stage 1). */
  confirmRuns: readonly (CaseCounts & { targetRuns: number; note?: string })[]
  /** Stage 1 flagged cases that were NOT confirmed (overflow > 3, `--no-confirm`, or skipped on budget). */
  unconfirmedFlags: readonly ReviewFlag[]
  hasHoldRegression: boolean
  hasIncomplete: boolean
  budgetExhausted: boolean
  stopped: string | null
  strictReview: boolean
  aggregateAlpha?: number
  confirmAlpha?: number
}

/**
 * Computes the overall compare verdict and exit code:
 * - `3`: stopped (isolation/preflight violation)
 * - `1`: blocked (aggregate CMH p <= 0.005, confirmed per-case Fisher p <= 0.01/3, or deterministic hold regression)
 * - `2`: incomplete (ungraded Stage 1 runs or mid-pass CLI change)
 * - `4`: review with `--strict-review` (unconfirmed/overflow flags, saturated Status replays, or exhausted budget)
 * - `0`: pass, or advisory review without `--strict-review` (prints explicit warning)
 */
export function evaluateCompare(input: EvaluateCompareInput): CompareSummary {
  const aggAlpha = input.aggregateAlpha ?? AGGREGATE_ALPHA
  const confAlpha = input.confirmAlpha ?? CONFIRM_ALPHA

  const blockMap = new Map<string, { suite: string; host: string; cases: CaseCounts[] }>()
  for (const c of input.stage1Cases) {
    const key = `${c.suite}::${c.host}`
    const existing = blockMap.get(key)
    if (existing) existing.cases.push(c)
    else blockMap.set(key, { suite: c.suite, host: c.host, cases: [c] })
  }
  const blocks = [...blockMap.values()].map(b => {
    if (b.suite === 'status' && input.statusRuns) {
      const hostRuns = input.statusRuns.filter(r => r.host === b.host)
      if (hostRuns.length > 0) return computeStatusBlockStats(b.host, b.cases, hostRuns, aggAlpha)
    }
    return computeBlockStats(b.suite, b.host, b.cases, aggAlpha)
  })
  const aggregateBlocks = blocks.filter(b => b.isBlocked)

  const confirmations: ConfirmResult[] = input.confirmRuns.map(c => {
    const exactP = fisherOneSidedP(c.candFails, c.candN, c.ctrlFails, c.ctrlN)
    const isComplete = c.candN >= c.targetRuns && c.ctrlN >= c.targetRuns
    return {
      suite: c.suite,
      host: c.host,
      name: c.name,
      candFails: c.candFails,
      candN: c.candN,
      ctrlFails: c.ctrlFails,
      ctrlN: c.ctrlN,
      exactP,
      isConfirmed: c.candN > 0 && c.ctrlN > 0 && exactP <= confAlpha,
      isComplete,
      ...(c.note ? { note: c.note } : {}),
    }
  })
  const confirmedBlocks = confirmations.filter(c => c.isConfirmed)

  const reviewFlags: ReviewFlag[] = [...input.unconfirmedFlags]
  for (const c of confirmations) {
    if (!c.isConfirmed && !c.isComplete) {
      reviewFlags.push({
        suite: c.suite,
        host: c.host,
        name: c.name,
        candFails: c.candFails,
        candN: c.candN,
        ctrlFails: c.ctrlFails,
        ctrlN: c.ctrlN,
        reason: c.note ?? `confirmation incomplete (${c.candN} cand, ${c.ctrlN} ctrl graded)`,
      })
    }
  }

  let verdict: CompareVerdict
  let exitCode: 0 | 1 | 2 | 3 | 4
  if (input.stopped !== null) {
    verdict = 'stopped'
    exitCode = 3
  } else if (aggregateBlocks.length > 0 || confirmedBlocks.length > 0 || input.hasHoldRegression) {
    verdict = 'block'
    exitCode = 1
  } else if (input.hasIncomplete) {
    verdict = 'incomplete'
    exitCode = 2
  } else if (reviewFlags.length > 0 || input.budgetExhausted) {
    verdict = 'review'
    exitCode = input.strictReview ? 4 : 0
  } else {
    verdict = 'pass'
    exitCode = 0
  }

  return {
    verdict,
    exitCode,
    blocks,
    aggregateBlocks,
    confirmations,
    confirmedBlocks,
    reviewFlags,
    hasHoldRegression: input.hasHoldRegression,
    budgetExhausted: input.budgetExhausted,
  }
}
