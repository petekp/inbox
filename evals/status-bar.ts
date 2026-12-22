/**
 * The Status suite's pass bar. A release run may block falsely with a chance of at most 0.05, split across four
 * families of tests. Within a family each test gets an equal share. Every test is an exact binomial evaluated in
 * log-space so large sample counts never overflow or underflow.
 */

/** Each family's share of the 0.05 chance that a release run blocks with every rate at its tolerance. */
const FAMILY_ALPHA = { replay: 0.033, short: 0.007, spread: 0.007, judge: 0.003 } as const

export type Family = keyof typeof FAMILY_ALPHA

/** The failure rate each kind of test allows. */
export const TOLERANCE = { modelRule: 0.1, missedGoal: 0.2, judgeCheck: 0.15 } as const

const LANCZOS_G = 7
const LANCZOS_C = [
  0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905,
  -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
]

function lgamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z)
  let x = LANCZOS_C[0]!
  const y = z - 1
  for (let i = 1; i < LANCZOS_C.length; i++) x += LANCZOS_C[i]! / (y + i)
  const t = y + LANCZOS_G + 0.5

  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(x)
}

function logBinomPmf(i: number, n: number, p: number): number {
  return lgamma(n + 1) - lgamma(i + 1) - lgamma(n - i + 1) + i * Math.log(p) + (n - i) * Math.log1p(-p)
}

/** The chance of at least `k` failures in `n` tries at rate `p`, summed in log-space. */
export function atLeast(k: number, n: number, p: number): number {
  if (k <= 0) return 1
  if (k > n || n <= 0) return 0
  if (p <= 0) return 0
  if (p >= 1) return 1
  let logSum = -Infinity
  for (let i = k; i <= n; i++) {
    const term = logBinomPmf(i, n, p)
    if (logSum === -Infinity) logSum = term
    else if (term > logSum) logSum = term + Math.log1p(Math.exp(logSum - term))
    else logSum += Math.log1p(Math.exp(term - logSum))
  }

  return Math.min(1, Math.exp(logSum))
}

/** The fewest failures in `n` tries that block at tolerance `p0` and chance `alpha`. `n + 1` when none can. */
export function blockAt(n: number, p0: number, alpha: number): number {
  for (let k = 0; k <= n; k++) if (atLeast(k, n, p0) <= alpha) return k

  return n + 1
}

/** The chance each of a family's `tests` tests may block falsely. */
export const alphaPerTest = (family: Family, tests: number) => FAMILY_ALPHA[family] / Math.max(1, tests)

/** The two-sided 95% Clopper-Pearson interval for `k` failures in `n` tries. */
export function interval(k: number, n: number): [number, number] {
  const solve = (isAbove: (p: number) => boolean) => {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (isAbove(mid)) hi = mid
      else lo = mid
    }
    return (lo + hi) / 2
  }
  if (n === 0) return [0, 1]
  const low = k === 0 ? 0 : solve(p => atLeast(k, n, p) >= 0.025)
  const high = k === n ? 1 : solve(p => 1 - atLeast(k + 1, n, p) <= 0.025)

  return [low, high]
}
