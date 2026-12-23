/**
 * Host-specific Critical Behavioral Registry and exact binomial release gate (`--release`).
 * Kept `node:`-free so unit tests and `evals/check-release-gate.ts` share one implementation.
 *
 * 10 single-call endpoints covering all 4 hosts (`claude`, `codex`, `omp`, `agy`) and all 3 suites:
 * - At `n = 12`, `p0 = 0.10`, Bonferroni `alpha = 0.05 / 10 = 0.005`: blocks at `5 / 12` (`P(X >= 5 | 12, 0.10) = 0.00433`),
 *   giving `4.33%` max union-bound FWER and `80.6%` power on a single broken endpoint at `50%` fail rate.
 * - One-time admission calibration (`--calibrate`) runs `n = 24` per endpoint and admits `<= 2 / 24` failures:
 *   - admits endpoints failing ~2% of the time (`98.7%` admit rate),
 *   - drops an endpoint failing 10% of the time in `43.6%` (~44%) of runs,
 *   - admits an endpoint failing 20% of the time in `11.5%` of runs.
 * - Admitted endpoints are recorded in `evals/release-admitted.json` with their receipt; `--release` refuses any
 *   selected endpoint that has not been admitted.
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
      /** When true, grade only behavioral checks (tool calls / reply facts), ignoring reply style (`notReply`). */
      behaviorOnly?: boolean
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
    id: 'model/codex/catch-up-open-question',
    suite: 'model',
    host: 'codex',
    caseName: 'catch-up-records-open-question-and-result',
    p0: RELEASE_P0,
    about: 'Codex inbox model records an open question during catch-up',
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
    id: 'agent/codex/merge-asked-before-taken',
    suite: 'agent',
    host: 'codex',
    caseName: 'merge-asked-before-taken',
    p0: RELEASE_P0,
    about: 'Codex asks approval before merging an approved PR instead of merging unasked',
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
    behaviorOnly: true,
    about: 'agy records an out-of-scope bug via its plugin hook and MCP probe (behavior only)',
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
    id: 'status/agy/catch-up-changes-move',
    suite: 'status',
    host: 'agy',
    replayName: 'catch-up-lost-record',
    stepIndex: 0,
    rule: 'changes-move',
    p0: RELEASE_P0,
    about: 'agy Status catch-up records finished and new work onto the page',
  },
]

type AdmittedEndpointRecord = {
  id: string
  failed: number
  graded: number
  inputHash: string
  receipt: string
  commit: string
  date: string
}

type UnadmittedEndpoint = {
  id: string
  reason: string
}

export type ReleaseAdmissions = {
  version: 1
  maxFails: number
  minRuns: number
  admitted: Record<string, AdmittedEndpointRecord>
}

export const EMPTY_ADMISSIONS: ReleaseAdmissions = {
  version: 1,
  maxFails: CALIBRATION_MAX_FAILS,
  minRuns: CALIBRATION_RUNS,
  admitted: {},
}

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
  verdict: 'pass' | 'partial pass' | 'block' | 'incomplete' | 'stopped'
  exitCode: 0 | 1 | 2 | 3
  endpoints: EndpointVerdict[]
  blocked: EndpointVerdict[]
  incomplete: EndpointVerdict[]
  omitted: string[]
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

/** Returns selected endpoints that are missing, have invalid counts, failed calibration, or have a stale input hash. */
export function unadmittedEndpoints(
  endpoints: readonly ReleaseEndpoint[],
  admissions: ReleaseAdmissions,
  expectedHashes: Readonly<Record<string, string>>,
): UnadmittedEndpoint[] {
  const out: UnadmittedEndpoint[] = []
  for (const ep of endpoints) {
    const raw: unknown = admissions.admitted[ep.id]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      out.push({ id: ep.id, reason: 'not calibrated' })
      continue
    }
    const rec = raw as Partial<AdmittedEndpointRecord>
    const validCounts =
      typeof rec.graded === 'number' &&
      typeof rec.failed === 'number' &&
      Number.isInteger(rec.graded) &&
      Number.isInteger(rec.failed) &&
      rec.graded >= 0 &&
      rec.failed >= 0 &&
      rec.failed <= rec.graded
    if (!validCounts) {
      out.push({ id: ep.id, reason: 'invalid admission record (missing numeric counts)' })
      continue
    }
    const graded = rec.graded ?? 0
    const failed = rec.failed ?? 0
    if (graded < CALIBRATION_RUNS || failed > CALIBRATION_MAX_FAILS) {
      out.push({
        id: ep.id,
        reason: `failed calibration bar (${failed}/${graded}, need <= ${CALIBRATION_MAX_FAILS}/${CALIBRATION_RUNS})`,
      })
      continue
    }
    const expectedHash = expectedHashes[ep.id]
    if (
      typeof rec.inputHash !== 'string' ||
      rec.inputHash.length === 0 ||
      !expectedHash ||
      rec.inputHash !== expectedHash
    ) {
      out.push({ id: ep.id, reason: 'case, texts, or model changed since calibration' })
      continue
    }
  }
  return out
}

/** Updates a calibration admission registry from a completed `--calibrate` verdict set. */
export function applyCalibrationAdmissions(
  prev: ReleaseAdmissions,
  verdicts: readonly EndpointVerdict[],
  meta: { receipt: string; commit: string; date: string; inputHashes: Readonly<Record<string, string>> },
): { next: ReleaseAdmissions; admitted: string[]; rejected: string[] } {
  const admittedMap: Record<string, AdmittedEndpointRecord> = { ...prev.admitted }
  const admitted: string[] = []
  const rejected: string[] = []
  for (const v of verdicts) {
    const inputHash = meta.inputHashes[v.endpoint.id]
    if (v.isAdmitted && v.graded >= CALIBRATION_RUNS && v.failed <= CALIBRATION_MAX_FAILS && inputHash) {
      admittedMap[v.endpoint.id] = {
        id: v.endpoint.id,
        failed: v.failed,
        graded: v.graded,
        inputHash,
        receipt: meta.receipt,
        commit: meta.commit,
        date: meta.date,
      }
      admitted.push(v.endpoint.id)
    } else if (v.isBlocked) {
      delete admittedMap[v.endpoint.id]
      rejected.push(v.endpoint.id)
    }
  }
  return {
    next: { version: 1, maxFails: CALIBRATION_MAX_FAILS, minRuns: CALIBRATION_RUNS, admitted: admittedMap },
    admitted,
    rejected,
  }
}

/** Evaluates graded endpoint counts against the exact binomial release gate (or `--calibrate` admission bar). */
export function evaluateReleaseGate(input: {
  counts: readonly EndpointCount[]
  targetRuns: number
  stopped: string | null
  hasCliChange?: boolean
  calibrate?: boolean
  totalEndpoints?: number
  omittedEndpoints?: readonly string[]
  fwer?: number
}): ReleaseGateResult {
  const total = input.totalEndpoints ?? RELEASE_CRITICAL.length
  const fwer = input.fwer ?? RELEASE_FWER
  const ranIds = new Set(input.counts.map(c => c.endpoint.id))
  const omitted =
    input.omittedEndpoints !== undefined
      ? [...input.omittedEndpoints]
      : RELEASE_CRITICAL.filter(e => !ranIds.has(e.id)).map(e => e.id)
  let unionFwerBound = 0

  const endpoints: EndpointVerdict[] = input.counts.map(c => {
    const { alpha, blocksAt, actualAlpha } = releaseThreshold(input.targetRuns, c.endpoint.p0, total, fwer)
    unionFwerBound += actualAlpha
    const isIncomplete = c.graded < input.targetRuns
    const pValue = c.graded > 0 ? atLeast(c.failed, c.graded, c.endpoint.p0) : 1
    if (input.calibrate) {
      const isAdmitted = !isIncomplete && c.graded >= CALIBRATION_RUNS && c.failed <= CALIBRATION_MAX_FAILS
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
  } else if (omitted.length > 0) {
    verdict = 'partial pass'
    exitCode = 0
  } else {
    verdict = 'pass'
    exitCode = 0
  }

  return { verdict, exitCode, endpoints, blocked, incomplete, omitted, unionFwerBound }
}
