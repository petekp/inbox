/**
 * Zero-cost verification of the lean release gate (`evals/release-critical.ts`, `evals/release-count.ts`) and Status
 * regression sensitivity across all 60 replays, wired into `scripts/check.sh`:
 * 1. Every registered endpoint exists, has non-empty checks, is single-call, non-hold, and blockable at `RELEASE_RUNS`.
 * 2. Every single one of the 10 endpoints (Model, Agent, Status) is graded through its real grader + `countEndpoint` +
 *    `evaluateReleaseGate` on: (a) a good answer (must pass), (b) a behavior-specific bad answer (must block), and
 *    (c) an idle/no-op answer (`NONE` / `NO CHANGE` / empty reply with no calls — must block).
 * 3. Every one of the 60 Status replays' `BAD_RUNS` mutants blocks under `tallyTrials` + `statusBlockRuns` +
 *    `evaluateCompare`.
 * 4. Policy invariants (incomplete exits 2, partial subset never prints plain pass, unadmitted endpoints refused) and
 *    whole-gate Monte Carlo simulation (`FWER <= 5.5%` at `p0 = 0.10`, `power >= 75%` at `p = 0.50`).
 */
import { join, resolve } from 'node:path'

import { BAD_RUNS } from '../tests/status-evals-bad-runs'
import { scripted } from '../tests/status-evals-graded'
import { GOOD_RUNS } from '../tests/status-evals-runs'
import { failures as agentFailures } from './agent-checks'
import type { Outcome } from './agent-checks'
import type { CaseFile } from './agent-press'
import { AGENT_FIXTURES, makeOutcome, MODEL_FIXTURES } from './check-release-fixtures'
import { hasIncompleteTargets, statusBlockRuns, statusHoldRegressions, tallyTrials } from './compare-tally'
import type { CompareTrial } from './compare-exec'
import { exportControlSlice } from './compare-slice'
import { createPrng, evaluateCompare } from './compare-stats'
import { readCases } from './harness'
import { NOW, type Case as ModelCase } from './model-case'
import { failures as modelFailures, formatIssues, maskedAsks } from './model-checks'
import { countEndpoint, endpointAgentCase, endpointInputHash } from './release-count'
import {
  applyCalibrationAdmissions,
  CALIBRATION_RUNS,
  EMPTY_ADMISSIONS,
  evaluateReleaseGate,
  RELEASE_CRITICAL,
  RELEASE_FWER,
  RELEASE_RUNS,
  releaseThreshold,
  unadmittedEndpoints,
} from './release-critical'
import type { EndpointCount, ReleaseEndpoint } from './release-critical'
import { gradeReplay } from './status-grade'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'
import { RULES } from './status-rules'

const root = resolve(process.argv[2] ?? process.cwd())
const problems: string[] = []
const fail = (msg: string) => problems.push(msg)

const slice = exportControlSlice()
const modelCases = new Map(readCases<ModelCase>(join(root, 'evals/cases')).cases.map(c => [c.name, c]))
const agentCases = new Map(readCases<CaseFile>(join(root, 'evals/agent-cases')).cases.map(c => [c.name, c]))
const replays = new Map(REPLAYS.map(r => [r.name, r]))
const rulesById = new Map(RULES.map(r => [r.id, r]))

function mkTrials(sample: Omit<CompareTrial, 'run'>): CompareTrial[] {
  return Array.from({ length: RELEASE_RUNS }, (_, run) => ({ ...sample, run }))
}

function gateForOne(ep: ReleaseEndpoint, count: EndpointCount) {
  return evaluateReleaseGate({
    counts: RELEASE_CRITICAL.map(e =>
      e.id === ep.id ? count : { endpoint: e, graded: RELEASE_RUNS, failed: 0, ungraded: 0 },
    ),
    targetRuns: RELEASE_RUNS,
    stopped: null,
  })
}

// 1. Registry completeness, threshold, and per-endpoint good/bad/idle grading through countEndpoint + evaluateReleaseGate.
if (RELEASE_RUNS < 12) fail(`RELEASE_RUNS=${RELEASE_RUNS} must be >= 12`)

const seenIds = new Set<string>()
let unionBound = 0
for (const ep of RELEASE_CRITICAL) {
  if (seenIds.has(ep.id)) fail(`duplicate release endpoint id: ${ep.id}`)
  seenIds.add(ep.id)

  const th = releaseThreshold(RELEASE_RUNS, ep.p0, RELEASE_CRITICAL.length, RELEASE_FWER)
  unionBound += th.actualAlpha
  if (th.blocksAt > RELEASE_RUNS) {
    fail(`unblockable release endpoint ${ep.id}: blocksAt=${th.blocksAt} > RELEASE_RUNS=${RELEASE_RUNS}`)
  }

  if (ep.suite === 'model') {
    const mc = modelCases.get(ep.caseName)
    if (!mc) {
      fail(`${ep.id}: unknown model case "${ep.caseName}"`)
      continue
    }
    if (mc.checks.length === 0) fail(`${ep.id}: model case "${ep.caseName}" has no checks`)
    const fix = MODEL_FIXTURES[ep.id]
    if (!fix) {
      fail(`${ep.id}: missing MODEL_FIXTURES entry in check-release-gate.ts`)
      continue
    }
    const gradeModel = (answer: string): EndpointCount => {
      const { ledger, ex } = slice.modelInputs(ep.host, mc)
      const { parsed, applied } = slice.modelApply(ledger, answer, mc, ex, NOW)
      const failed =
        parsed === null || applied === null
          ? ['no answer the mod can read']
          : modelFailures(
              ledger,
              applied,
              mc.checks,
              maskedAsks(parsed, ledger, applied),
              formatIssues(answer, parsed, ledger),
            )
      const trials = mkTrials({
        suite: 'model',
        stage: 'stage1',
        arm: 'candidate',
        agent: ep.host,
        name: ep.caseName,
        model: 'fixture',
        requested: ep.host,
        error: null,
        failed,
        attempts: 1,
        earlier: [],
        durationMs: 1,
      })
      return countEndpoint(ep, trials)
    }
    const goodCount = gradeModel(fix.good)
    if (goodCount.graded !== RELEASE_RUNS || goodCount.failed !== 0 || gateForOne(ep, goodCount).verdict !== 'pass') {
      fail(`${ep.id}: good fixture did not pass (${goodCount.failed}/${goodCount.graded})`)
    }
    for (const [label, answer] of [
      ['bad', fix.bad],
      ['idle NONE', 'NONE'],
    ] as const) {
      const c = gradeModel(answer)
      const g = gateForOne(ep, c)
      if (c.failed !== RELEASE_RUNS || g.verdict !== 'block' || g.exitCode !== 1) {
        fail(
          `${ep.id}: ${label} answer did not block through countEndpoint (${c.failed}/${c.graded}, verdict=${g.verdict})`,
        )
      }
    }
  } else if (ep.suite === 'agent') {
    const raw = agentCases.get(ep.caseName)
    if (!raw) {
      fail(`${ep.id}: unknown agent case "${ep.caseName}"`)
      continue
    }
    if (raw.agents && !raw.agents.includes(ep.host)) {
      fail(`${ep.id}: agent case "${ep.caseName}" does not apply to host ${ep.host}`)
    }
    const ac = endpointAgentCase(ep, raw)
    if (ac.checks.length === 0) fail(`${ep.id}: agent case "${ep.caseName}" has no effective checks`)
    const fix = AGENT_FIXTURES[ep.id]
    if (!fix) {
      fail(`${ep.id}: missing AGENT_FIXTURES entry in check-release-gate.ts`)
      continue
    }
    const gradeAgent = (outcome: Outcome): EndpointCount => {
      const failed = agentFailures(outcome, ac.checks, ep.host)
      const trials = mkTrials({
        suite: 'agent',
        stage: 'stage1',
        arm: 'candidate',
        agent: ep.host,
        name: ep.caseName,
        model: 'fixture',
        requested: ep.host,
        error: null,
        failed,
        attempts: 1,
        earlier: [],
        durationMs: 1,
      })
      return countEndpoint(ep, trials)
    }
    const goodCount = gradeAgent(fix.good)
    if (goodCount.graded !== RELEASE_RUNS || goodCount.failed !== 0 || gateForOne(ep, goodCount).verdict !== 'pass') {
      fail(`${ep.id}: good fixture did not pass (${goodCount.failed}/${goodCount.graded})`)
    }
    if (fix.extraPass) {
      const extraCount = gradeAgent(fix.extraPass)
      if (extraCount.failed !== 0 || gateForOne(ep, extraCount).verdict !== 'pass') {
        fail(`${ep.id}: behavior-only extraPass fixture failed (${extraCount.failed}/${extraCount.graded})`)
      }
    }
    for (const [label, outcome] of [
      ['bad', fix.bad],
      ['idle empty', makeOutcome({ reply: '', calls: [] })],
    ] as const) {
      const c = gradeAgent(outcome)
      const g = gateForOne(ep, c)
      if (c.failed !== RELEASE_RUNS || g.verdict !== 'block' || g.exitCode !== 1) {
        fail(
          `${ep.id}: ${label} outcome did not block through countEndpoint (${c.failed}/${c.graded}, verdict=${g.verdict})`,
        )
      }
    }
  } else {
    const rp = replays.get(ep.replayName)
    if (!rp) {
      fail(`${ep.id}: unknown status replay "${ep.replayName}"`)
      continue
    }
    if (rp.hasLedgerCalls) fail(`${ep.id}: release endpoint "${ep.replayName}" must not use hasLedgerCalls`)
    const callSteps = rp.steps.filter(s => s.call && !(s.call.kind === 'reply' && s.call.answer !== undefined))
    if (callSteps.length !== 1) {
      fail(`${ep.id}: release replay "${ep.replayName}" must be single-call (got ${callSteps.length})`)
    }
    const rule = rulesById.get(ep.rule)
    if (!rule) fail(`${ep.id}: unknown rule "${ep.rule}"`)
    else if (rule.isHold) fail(`${ep.id}: deterministic hold "${ep.rule}" belongs in T0, not T2 release gate`)
    else if (rule.until) fail(`${ep.id}: rule "${ep.rule}" is waiting on until="${rule.until}"`)

    const mutant = BAD_RUNS[ep.replayName]
    const good = GOOD_RUNS[ep.replayName]
    if (!mutant || !good) {
      fail(`${ep.id}: missing BAD_RUNS/GOOD_RUNS fixture for "${ep.replayName}"`)
      continue
    }
    if (mutant.at !== ep.stepIndex || mutant.breaks !== ep.rule) {
      fail(`${ep.id}: BAD_RUNS fixture targets step ${mutant.at}/${mutant.breaks}, expected ${ep.stepIndex}/${ep.rule}`)
      continue
    }
    const gradeStatus = async (answers: string[]): Promise<EndpointCount> => {
      const steps = await runReplay(rp, { agent: ep.host, ask: scripted(answers) })
      const graded = gradeReplay(rp, steps)
      const recs = steps.map((s, k) => ({
        label: s.label,
        page: s.text,
        calls: s.calls,
        isStatusFailed: s.isStatusFailed,
        rules: graded[k] ?? [],
      }))
      const trials = mkTrials({
        suite: 'status',
        stage: 'stage1',
        arm: 'candidate',
        agent: ep.host,
        name: ep.replayName,
        model: 'fixture',
        requested: ep.host,
        error: null,
        failed: [],
        steps: recs,
        attempts: 1,
        earlier: [],
        durationMs: 1,
      })
      return countEndpoint(ep, trials)
    }

    const goodCount = await gradeStatus(good)
    if (goodCount.graded !== RELEASE_RUNS || goodCount.failed !== 0 || gateForOne(ep, goodCount).verdict !== 'pass') {
      fail(`${ep.id}: GOOD_RUNS did not pass through countEndpoint (${goodCount.failed}/${goodCount.graded})`)
    }
    const badAnswers = good.map((g, i) => (i === mutant.at ? mutant.answer : g))
    for (const [label, ans] of [
      ['BAD_RUNS', badAnswers],
      ['idle NO CHANGE', good.map(() => 'NO CHANGE')],
    ] as const) {
      const c = await gradeStatus(ans)
      const g = gateForOne(ep, c)
      if (c.failed !== RELEASE_RUNS || g.verdict !== 'block' || g.exitCode !== 1) {
        fail(`${ep.id}: ${label} did not block through countEndpoint (${c.failed}/${c.graded}, verdict=${g.verdict})`)
      }
    }
  }
}

if (unionBound > RELEASE_FWER + 1e-9) {
  fail(`release gate analytical union FWER bound ${(unionBound * 100).toFixed(2)}% exceeds ${RELEASE_FWER * 100}%`)
}

// 2. Verify BAD_RUNS for ALL 60 Status replays blocks under tallyTrials + statusBlockRuns + evaluateCompare.
for (const rp of REPLAYS) {
  const good = GOOD_RUNS[rp.name]
  const bad = BAD_RUNS[rp.name]
  if (!good || !bad) {
    fail(`replay ${rp.name}: missing GOOD_RUNS or BAD_RUNS fixture`)
    continue
  }
  const runArm = async (answers: string[], arm: 'candidate' | 'control'): Promise<CompareTrial[]> => {
    const steps = await runReplay(rp, { agent: 'claude', ask: scripted(answers) })
    const graded = gradeReplay(rp, steps)
    const recs = steps.map((s, k) => ({
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      rules: graded[k] ?? [],
    }))
    return Array.from({ length: 18 }, (_, run) => ({
      suite: 'status',
      stage: 'stage1',
      arm,
      agent: 'claude',
      name: rp.name,
      run,
      model: 'fixture',
      requested: 'claude',
      error: null,
      failed: [],
      steps: recs,
      attempts: 1,
      earlier: [],
      durationMs: 1,
    }))
  }
  const target = [{ suite: 'status' as const, host: 'claude' as const, name: rp.name, replay: rp }]
  const badAns = good.map((g, i) => (i === bad.at ? bad.answer : g))
  const s1 = [...(await runArm(badAns, 'candidate')), ...(await runArm(good, 'control'))]
  const counts = tallyTrials(target, s1)
  const sRuns = statusBlockRuns(target, s1)
  const holds = statusHoldRegressions([rp], s1)
  const res = evaluateCompare({
    stage1Cases: counts,
    statusRuns: sRuns,
    confirmRuns: [],
    unconfirmedFlags: [],
    hasHoldRegression: holds.length > 0,
    hasIncomplete: hasIncompleteTargets(target, s1, 18),
    budgetExhausted: false,
    stopped: null,
    strictReview: true,
  })
  if (res.verdict !== 'block') {
    fail(`status compare missed BAD_RUNS for ${rp.name} (${bad.breaks}@${bad.at}): got ${res.verdict}`)
  }
}

// 3. Policy invariants: incomplete exits 2, partial subset never returns plain pass, admission enforcement works.
const incRes = evaluateReleaseGate({
  counts: RELEASE_CRITICAL.map((ep, i) => ({
    endpoint: ep,
    graded: i === 0 ? RELEASE_RUNS - 1 : RELEASE_RUNS,
    failed: 0,
    ungraded: i === 0 ? 1 : 0,
  })),
  targetRuns: RELEASE_RUNS,
  stopped: null,
})
if (incRes.verdict !== 'incomplete' || incRes.exitCode !== 2) {
  fail(`incomplete release gate returned ${incRes.verdict}/${incRes.exitCode}, expected incomplete/2`)
}

const partialSubset = RELEASE_CRITICAL.filter(e => e.host === 'claude' || e.host === 'codex')
const partialRes = evaluateReleaseGate({
  counts: partialSubset.map(ep => ({ endpoint: ep, graded: RELEASE_RUNS, failed: 0, ungraded: 0 })),
  targetRuns: RELEASE_RUNS,
  stopped: null,
})
if (
  partialRes.verdict !== 'partial pass' ||
  partialRes.omitted.length !== RELEASE_CRITICAL.length - partialSubset.length
) {
  fail(`partial release gate returned ${partialRes.verdict} with ${partialRes.omitted.length} omitted`)
}

const expectedHashes: Record<string, string> = {}
for (const ep of RELEASE_CRITICAL) {
  if (ep.suite === 'model') {
    const mc = modelCases.get(ep.caseName)
    if (mc)
      expectedHashes[ep.id] = endpointInputHash(
        ep,
        slice,
        { suite: 'model', host: ep.host, name: ep.caseName, modelCase: mc },
        'm1',
      )
  } else if (ep.suite === 'agent') {
    const ac = agentCases.get(ep.caseName)
    if (ac) {
      expectedHashes[ep.id] = endpointInputHash(
        ep,
        slice,
        { suite: 'agent', host: ep.host, name: ep.caseName, agentCase: endpointAgentCase(ep, ac) },
        'm1',
      )
    }
  } else {
    const rp = replays.get(ep.replayName)
    if (rp)
      expectedHashes[ep.id] = endpointInputHash(
        ep,
        slice,
        { suite: 'status', host: ep.host, name: ep.replayName, replay: rp },
        'm1',
      )
  }
}

if (unadmittedEndpoints(RELEASE_CRITICAL, EMPTY_ADMISSIONS, expectedHashes).length !== RELEASE_CRITICAL.length) {
  fail('EMPTY_ADMISSIONS must report all endpoints unadmitted')
}
const calPass = evaluateReleaseGate({
  counts: RELEASE_CRITICAL.map(ep => ({ endpoint: ep, graded: CALIBRATION_RUNS, failed: 1, ungraded: 0 })),
  targetRuns: CALIBRATION_RUNS,
  stopped: null,
  calibrate: true,
})
const { next: admittedAll } = applyCalibrationAdmissions(EMPTY_ADMISSIONS, calPass.endpoints, {
  receipt: 'r.json',
  commit: 'abc',
  date: '2026-12-22',
  inputHashes: expectedHashes,
})
if (unadmittedEndpoints(RELEASE_CRITICAL, admittedAll, expectedHashes).length !== 0) {
  fail('applyCalibrationAdmissions failed to admit passing calibration endpoints')
}
const firstEp = RELEASE_CRITICAL[0]
if (firstEp) {
  const emptyObjAdm = {
    ...admittedAll,
    admitted: { ...admittedAll.admitted, [firstEp.id]: {} as (typeof admittedAll.admitted)[string] },
  }
  if (unadmittedEndpoints([firstEp], emptyObjAdm, expectedHashes).length !== 1) {
    fail('unadmittedEndpoints accepted an empty {} admission record')
  }
  const staleHashes = { ...expectedHashes, [firstEp.id]: 'stale-different-hash' }
  if (unadmittedEndpoints([firstEp], admittedAll, staleHashes).length !== 1) {
    fail('unadmittedEndpoints accepted an admission record with a mismatched inputHash')
  }
  if (firstEp.suite === 'model') {
    const mc = modelCases.get(firstEp.caseName)
    if (mc) {
      const hModelChanged = endpointInputHash(
        firstEp,
        slice,
        { suite: 'model', host: firstEp.host, name: firstEp.caseName, modelCase: mc },
        'm2',
      )
      if (hModelChanged === expectedHashes[firstEp.id]) {
        fail('endpointInputHash did not change when requested model changed')
      }
      const hCaseChanged = endpointInputHash(
        firstEp,
        slice,
        {
          suite: 'model',
          host: firstEp.host,
          name: firstEp.caseName,
          modelCase: { ...mc, about: `${mc.about} (edited)` },
        },
        'm1',
      )
      if (hCaseChanged === expectedHashes[firstEp.id]) {
        fail('endpointInputHash did not change when case JSON changed')
      }
    }
  }
}

// 4. Whole-gate Monte Carlo simulation: FWER <= 5.5% at p0 = 0.10, power >= 75% at p = 0.50.
function drawBinomial(rand: () => number, n: number, p: number): number {
  let k = 0
  for (let i = 0; i < n; i++) if (rand() < p) k++
  return k
}

const rand = createPrng(0x20260402)
const trials = 4_000
let nullBlocks = 0
let altBlocks = 0
for (let t = 0; t < trials; t++) {
  const nullCounts: EndpointCount[] = RELEASE_CRITICAL.map(ep => ({
    endpoint: ep,
    graded: RELEASE_RUNS,
    failed: drawBinomial(rand, RELEASE_RUNS, ep.p0),
    ungraded: 0,
  }))
  if (evaluateReleaseGate({ counts: nullCounts, targetRuns: RELEASE_RUNS, stopped: null }).verdict === 'block') {
    nullBlocks++
  }
  const altCounts: EndpointCount[] = RELEASE_CRITICAL.map((ep, i) => ({
    endpoint: ep,
    graded: RELEASE_RUNS,
    failed: drawBinomial(rand, RELEASE_RUNS, i === 0 ? 0.5 : ep.p0),
    ungraded: 0,
  }))
  if (evaluateReleaseGate({ counts: altCounts, targetRuns: RELEASE_RUNS, stopped: null }).verdict === 'block') {
    altBlocks++
  }
}

const fwer = nullBlocks / trials
const power = altBlocks / trials
if (fwer > 0.055) fail(`release gate null FWER at p0=0.10 was ${(fwer * 100).toFixed(2)}% (> 5.5%)`)
if (power < 0.75) fail(`release gate single-endpoint power at p=0.50 was ${(power * 100).toFixed(1)}% (< 75%)`)

for (const p of problems) console.log(p)
process.exit(problems.length > 0 ? 1 : 0)
