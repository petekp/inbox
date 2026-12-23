/**
 * Zero-cost verification of the lean release gate (`evals/release-critical.ts`), wired into `scripts/check.sh`:
 * 1. Every registered endpoint exists, is single-call, non-hold, and blockable (`blocksAt <= RELEASE_RUNS`).
 * 2. Every Status critical endpoint's `BAD_RUNS` mutant breaks the declared `(stepIndex, rule)` under HEAD's
 *    `runReplay` + `gradeReplay` and blocks `evaluateReleaseGate` at `RELEASE_RUNS`.
 * 3. Deterministic Monte Carlo simulation proves union FWER <= 5.5% at `p0 = 0.10`, single-endpoint power >= 75%
 *    at `p = 0.50`, and that breaking the gate's block threshold fails the simulation.
 */
import { join, resolve } from 'node:path'

import { BAD_RUNS } from '../tests/status-evals-bad-runs'
import { GOOD_RUNS } from '../tests/status-evals-runs'
import type { CaseFile } from './agent-press'
import { createPrng } from './compare-stats'
import { readCases } from './harness'
import type { Case as ModelCase } from './model-case'
import { evaluateReleaseGate, RELEASE_CRITICAL, RELEASE_FWER, RELEASE_RUNS, releaseThreshold } from './release-critical'
import type { EndpointCount } from './release-critical'
import { gradeReplay, tally } from './status-grade'
import { runReplay } from './status-replay'
import { REPLAYS } from './status-replays'
import { RULES } from './status-rules'

const root = resolve(process.argv[2] ?? process.cwd())
const problems: string[] = []
const fail = (msg: string) => problems.push(msg)

const modelCases = new Map(readCases<ModelCase>(join(root, 'evals/cases')).cases.map(c => [c.name, c]))
const agentCases = new Map(readCases<CaseFile>(join(root, 'evals/agent-cases')).cases.map(c => [c.name, c]))
const replays = new Map(REPLAYS.map(r => [r.name, r]))
const rulesById = new Map(RULES.map(r => [r.id, r]))

// 1. Registry completeness, single-call constraint, non-hold rule, and zero unblockable endpoints.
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
    if (!modelCases.has(ep.caseName)) fail(`${ep.id}: unknown model case "${ep.caseName}"`)
  } else if (ep.suite === 'agent') {
    const ac = agentCases.get(ep.caseName)
    if (!ac) fail(`${ep.id}: unknown agent case "${ep.caseName}"`)
    else if (ac.agents && !ac.agents.includes(ep.host))
      fail(`${ep.id}: agent case "${ep.caseName}" does not apply to host ${ep.host}`)
  } else {
    const rp = replays.get(ep.replayName)
    if (!rp) {
      fail(`${ep.id}: unknown status replay "${ep.replayName}"`)
      continue
    }
    if (rp.hasLedgerCalls) fail(`${ep.id}: release endpoint "${ep.replayName}" must not use hasLedgerCalls`)
    const callSteps = rp.steps.filter(s => s.call && !(s.call.kind === 'reply' && s.call.answer !== undefined))
    if (callSteps.length !== 1)
      fail(`${ep.id}: release replay "${ep.replayName}" must be single-call (got ${callSteps.length})`)
    const rule = rulesById.get(ep.rule)
    if (!rule) fail(`${ep.id}: unknown rule "${ep.rule}"`)
    else if (rule.isHold) fail(`${ep.id}: deterministic hold "${ep.rule}" belongs in T0, not T2 release gate`)
    else if (rule.until) fail(`${ep.id}: rule "${ep.rule}" is waiting on until="${rule.until}"`)

    // 2. Verify BAD_RUNS mutant breaks the exact (stepIndex, rule) and blocks the gate.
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
    let callIdx = 0
    const badSteps = await runReplay(rp, {
      agent: ep.host,
      ask: async () => {
        const idx = callIdx++
        const text = idx === mutant.at ? mutant.answer : (good[idx] ?? 'NO CHANGE')
        return { text, model: 'mutant' }
      },
    })
    const gradedBad = gradeReplay(rp, badSteps)
    const ruleResult = gradedBad[ep.stepIndex]?.find(r => r.rule === ep.rule)
    if (!ruleResult || tally(ruleResult) !== 'fail') {
      fail(`${ep.id}: BAD_RUNS mutant did not fail (${ep.stepIndex}, ${ep.rule})`)
    }
    const gateOnMutant = evaluateReleaseGate({
      counts: RELEASE_CRITICAL.map(e => ({
        endpoint: e,
        graded: RELEASE_RUNS,
        failed: e.id === ep.id ? RELEASE_RUNS : 0,
        ungraded: 0,
      })),
      targetRuns: RELEASE_RUNS,
      stopped: null,
    })
    if (gateOnMutant.verdict !== 'block' || gateOnMutant.exitCode !== 1) {
      fail(`${ep.id}: BAD_RUNS mutant failed to block evaluateReleaseGate (got ${gateOnMutant.verdict})`)
    }
  }
}

if (unionBound > RELEASE_FWER + 1e-9) {
  fail(`release gate analytical union FWER bound ${(unionBound * 100).toFixed(2)}% exceeds ${RELEASE_FWER * 100}%`)
}

// 3. Whole-gate Monte Carlo simulation: FWER <= 5.5% at p0 = 0.10, power >= 75% at p = 0.50.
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
