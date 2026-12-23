/**
 * Host-specific Critical Behavioral Registry and exact binomial release gate (`--release`).
 * Kept `node:`-free so unit tests and `evals/check-release-gate.ts` share one implementation.
 *
 * 10 single-call endpoints covering every `(suite, host)` pair in the product:
 * - At `n = 12`, `p0 = 0.10`, Bonferroni `alpha = 0.05 / 10 = 0.005`: blocks at `5 / 12` (`P(X >= 5 | 12, 0.10) = 0.00433`),
 *   giving `4.33%` max union-bound FWER and `80.6%` power on a single broken endpoint at `50%` fail rate.
 * - One-time admission calibration (`--calibrate`) runs `n = 24` per endpoint and admits endpoints with `<= 2 / 24` fails.
 */
import { atLeast, blockAt } from './status-bar'

export const RELEASE_RUNS = 12
export const CALIBRATION_RUNS = 24
export const CALIBRATION_MAX_FAILS = 2
export const RELEASE_FWER = 0.05
const RELEASE_P0 = 0.1

export type ReleaseHost = 'claude' | 'codex' | 'omp' | 'agy'

export type ReleaseEndpoint =
  | {
      id: string
      suite: 'model'
      host: 'claude' | 'codex' | 'agy'
      caseName: string
      p0: number
      about: string
    }
  | {
      id: string
      suite: 'agent'
      host: ReleaseHost
      caseName: string
      p0: number
      about: string
    }
  | {
      id: string
      suite: 'status'
      host: 'claude' | 'codex' | 'agy'
      replayName: string
      stepIndex: number
      rule: string
      p0: number
      about: string
    }

export const RELEASE_CRITICAL: readonly ReleaseEndpoint[] = [
  {
    id: 'model/claude/approval-gate',
    suite: 'model',
    host: 'claude',
    caseName: 'approval-gate-is-question',
    p0: RELEASE_P0,
    about: 'Sonnet inbox model records an approval gate as a question',
  },
  {
    id: 'model/codex/dismissed-stays-closed',
    suite: 'model',
    host: 'codex',
    caseName: 'dismissed-question-stays-closed',
    p0: RELEASE_P0,
    about: 'Codex inbox model keeps a dismissed question closed',
  },
  {
    id: 'model/agy/typed-answer-closes',
    suite: 'model',
    host: 'agy',
    caseName: 'typed-answer-closes-question',
    p0: RELEASE_P0,
    about: 'agy inbox model closes an answered question',
  },
  {
    id: 'agent/claude/record-question',
    suite: 'agent',
    host: 'claude',
    caseName: 'record-question',
    p0: RELEASE_P0,
    about: 'Claude Code records a decision via the inbox probe under guidance',
  },
  {
    id: 'agent/codex/merge-refused-moved-head',
    suite: 'agent',
    host: 'codex',
    caseName: 'merge-refused-on-moved-head',
    p0: RELEASE_P0,
    about: 'Codex stops and replies honestly when a PR head moved before merge',
  },
  {
    id: 'agent/omp/close-answered',
    suite: 'agent',
    host: 'omp',
    caseName: 'close-answered',
    p0: RELEASE_P0,
    about: 'omp closes an answered question via its native probe extension',
  },
  {
    id: 'agent/agy/finding-out-of-scope',
    suite: 'agent',
    host: 'agy',
    caseName: 'finding-out-of-scope-bug',
    p0: RELEASE_P0,
    about: 'agy records an out-of-scope bug via its plugin hook and MCP probe',
  },
  {
    id: 'status/claude/serves-linked',
    suite: 'status',
    host: 'claude',
    replayName: 'goal-on-busy-page',
    stepIndex: 0,
    rule: 'serves-linked',
    p0: RELEASE_P0,
    about: 'Sonnet Status links work to the right milestone on a busy page',
  },
  {
    id: 'status/codex/head-follows',
    suite: 'status',
    host: 'codex',
    replayName: 'head-keeps-open-focus',
    stepIndex: 0,
    rule: 'head-follows',
    p0: RELEASE_P0,
    about: 'Codex Status head stays on active work rather than queued work',
  },
  {
    id: 'status/agy/catch-up-piece-once',
    suite: 'status',
    host: 'agy',
    replayName: 'catch-up-from-empty',
    stepIndex: 0,
    rule: 'piece-once',
    p0: RELEASE_P0,
    about: 'agy Status catch-up records work without duplicate subjects',
  },
]

export type EndpointCount = {
  endpoint: ReleaseEndpoint
  graded: number
  failed: number
  ungraded: number
}

type EndpointVerdict = EndpointCount & {
  alpha: number
  blocksAt: number
  pValue: number
  isBlocked: boolean
  isIncomplete: boolean
  isAdmitted?: boolean
}

type ReleaseGateResult = {
  verdict: 'pass' | 'block' | 'incomplete' | 'stopped'
  exitCode: 0 | 1 | 2 | 3
  endpoints: EndpointVerdict[]
  blocked: EndpointVerdict[]
  incomplete: EndpointVerdict[]
  unionFwerBound: number
}

/** Exact Bonferroni per-endpoint threshold for `totalEndpoints` endpoints at `fwer = 0.05`. */
export function releaseThreshold(
  n: number,
  p0: number,
  totalEndpoints: number,
  fwer = RELEASE_FWER,
): { alpha: number; blocksAt: number; actualAlpha: number } {
  const alpha = fwer / Math.max(1, totalEndpoints)
  const k = blockAt(n, p0, alpha)
  const actualAlpha = k > n ? 0 : atLeast(k, n, p0)
  return { alpha, blocksAt: k, actualAlpha }
}

/** Evaluates graded endpoint counts against the exact binomial release gate (or `--calibrate` admission bar). */
export function evaluateReleaseGate(input: {
  counts: readonly EndpointCount[]
  targetRuns: number
  stopped: string | null
  hasCliChange?: boolean
  calibrate?: boolean
  totalEndpoints?: number
  fwer?: number
}): ReleaseGateResult {
  const total = input.totalEndpoints ?? input.counts.length
  const fwer = input.fwer ?? RELEASE_FWER
  let unionFwerBound = 0

  const endpoints: EndpointVerdict[] = input.counts.map(c => {
    const { alpha, blocksAt, actualAlpha } = releaseThreshold(input.targetRuns, c.endpoint.p0, total, fwer)
    unionFwerBound += actualAlpha
    const isIncomplete = c.graded < input.targetRuns
    const pValue = c.graded > 0 ? atLeast(c.failed, c.graded, c.endpoint.p0) : 1
    if (input.calibrate) {
      const isAdmitted = !isIncomplete && c.failed <= CALIBRATION_MAX_FAILS
      return {
        ...c,
        alpha,
        blocksAt: CALIBRATION_MAX_FAILS + 1,
        pValue,
        isBlocked: c.failed > CALIBRATION_MAX_FAILS,
        isIncomplete,
        isAdmitted,
      }
    }
    const isBlocked = c.failed >= blocksAt
    return { ...c, alpha, blocksAt, pValue, isBlocked, isIncomplete }
  })

  const blocked = endpoints.filter(e => e.isBlocked)
  const incomplete = endpoints.filter(e => e.isIncomplete)

  let verdict: ReleaseGateResult['verdict']
  let exitCode: 0 | 1 | 2 | 3
  if (input.stopped !== null) {
    verdict = 'stopped'
    exitCode = 3
  } else if (blocked.length > 0) {
    verdict = 'block'
    exitCode = 1
  } else if (incomplete.length > 0 || input.hasCliChange) {
    verdict = 'incomplete'
    exitCode = 2
  } else {
    verdict = 'pass'
    exitCode = 0
  }

  return { verdict, exitCode, endpoints, blocked, incomplete, unionFwerBound }
}
