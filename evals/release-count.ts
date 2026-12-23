import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import type { CaseFile } from './agent-press'
import type { CompareTrial, TrialTarget } from './compare-exec'
import type { ControlSlice } from './compare-slice'
import { sha256 } from './eval-receipts'
import { EMPTY_ADMISSIONS } from './release-critical'
import type { EndpointCount, ReleaseAdmissions, ReleaseEndpoint } from './release-critical'
import { tally } from './status-grade'

/** Returns the effective agent case for a release endpoint (dropping reply-style `notReply` checks when `behaviorOnly`). */
export function endpointAgentCase(ep: ReleaseEndpoint, agentCase: CaseFile): CaseFile {
  if (ep.suite !== 'agent' || !ep.behaviorOnly) return agentCase
  return {
    ...agentCase,
    checks: agentCase.checks.filter(k => !('notReply' in k)),
  }
}

/** Counts graded, failed, and ungraded candidate trials for one release endpoint. */
export function countEndpoint(ep: ReleaseEndpoint, trials: readonly CompareTrial[]): EndpointCount {
  const name = ep.suite === 'status' ? ep.replayName : ep.caseName
  const mine = trials.filter(
    t => t.arm === 'candidate' && t.suite === ep.suite && t.agent === ep.host && t.name === name,
  )
  if (ep.suite !== 'status') {
    const clean = mine.filter(t => !t.error && !t.incompleteReason)
    return {
      endpoint: ep,
      graded: clean.length,
      failed: clean.filter(t => t.failed.length > 0).length,
      ungraded: mine.length - clean.length,
    }
  }
  let graded = 0
  let failed = 0
  let ungraded = 0
  for (const t of mine) {
    if (t.error || t.incompleteReason || !t.steps) {
      ungraded++
      continue
    }
    const step = t.steps[ep.stepIndex]
    const rule = step?.rules.find(r => r.rule === ep.rule)
    const verdict = rule ? tally(rule) : null
    if (verdict === null) {
      ungraded++
      continue
    }
    graded++
    if (verdict === 'fail') failed++
  }
  return { endpoint: ep, graded, failed, ungraded }
}

/** Loads the calibration admission registry JSON (returning `EMPTY_ADMISSIONS` when missing). */
export function readAdmissions(path: string): ReleaseAdmissions {
  if (!existsSync(path)) return EMPTY_ADMISSIONS
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<ReleaseAdmissions>
  return {
    version: 1,
    maxFails: typeof parsed.maxFails === 'number' ? parsed.maxFails : EMPTY_ADMISSIONS.maxFails,
    minRuns: typeof parsed.minRuns === 'number' ? parsed.minRuns : EMPTY_ADMISSIONS.minRuns,
    admitted: parsed.admitted && typeof parsed.admitted === 'object' ? parsed.admitted : {},
  }
}

/** Writes the calibration admission registry JSON with stable formatting. */
export function writeAdmissions(path: string, admissions: ReleaseAdmissions): void {
  writeFileSync(path, `${JSON.stringify(admissions, null, 2)}\n`)
}

/**
 * Computes a deterministic content hash of everything a release endpoint depends on: its case/replay definition, the
 * texts the model reads for it, and the requested model. Any change invalidates prior calibration admissions.
 */
export function endpointInputHash(
  ep: ReleaseEndpoint,
  slice: ControlSlice,
  target: TrialTarget,
  requestedModel: string,
): string {
  if (ep.suite === 'model' && target.suite === 'model') {
    const inputs = slice.modelInputs(ep.host, target.modelCase)
    return sha256(
      JSON.stringify({
        id: ep.id,
        suite: ep.suite,
        host: ep.host,
        model: requestedModel,
        case: target.modelCase,
        system: inputs.system,
        prompt: inputs.prompt,
        ledger: inputs.ledger,
      }),
    )
  }
  if (ep.suite === 'agent' && target.suite === 'agent') {
    const agentCase = slice.agentWithPrompt(target.agentCase)
    const hostGuidance =
      ep.host === 'codex'
        ? slice.agentCodexGuidance()
        : ep.host === 'agy'
          ? slice.agentAgyGuidance()
          : ep.host === 'claude'
            ? slice.agentClaudeGuidedClose()
            : ''
    return sha256(
      JSON.stringify({
        id: ep.id,
        suite: ep.suite,
        host: ep.host,
        model: requestedModel,
        behaviorOnly: Boolean(ep.behaviorOnly),
        case: target.agentCase,
        guidance: slice.agentGuidance(ep.host),
        hostGuidance,
        reads: slice.agentReadsFor(ep.host, agentCase, true),
      }),
    )
  }
  if (ep.suite === 'status' && target.suite === 'status') {
    return sha256(
      JSON.stringify({
        id: ep.id,
        suite: ep.suite,
        host: ep.host,
        model: requestedModel,
        replay: target.replay.name,
        stepIndex: ep.stepIndex,
        rule: ep.rule,
        start: target.replay.start,
        steps: target.replay.steps,
        prompts: slice.statusProbeTexts(ep.host, target.replay, []),
      }),
    )
  }
  throw new Error(`Mismatched target suite for release endpoint ${ep.id}`)
}
