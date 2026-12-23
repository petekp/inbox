import type { Arm, CaseCounts, StatusReplayRuns } from './compare-stats'
import type { CompareTrial, TrialTarget } from './compare-exec'
import { tally } from './status-grade'
import type { Replay } from './status-replay'
import { stepName } from './status-report'

/**
 * Aggregates graded trial counts per stratum for one stage.
 * Model and agent emit one stratum per `(suite, host, case)`.
 * Status emits one stratum per `(host, replay, step, rule)` for every non-hold, non-`until` rule that had at least one
 * opportunity in either arm, using EVERY clean run of the replay as the arm denominator and counting "no opportunity"
 * (`tally(r) === null`) as not failed. That prevents a candidate-only regression (e.g. `18/18` vs `0/0`) from passing.
 */
export function tallyTrials(targets: readonly TrialTarget[], trials: readonly CompareTrial[]): CaseCounts[] {
  const out: CaseCounts[] = []
  for (const t of targets) {
    const mine = trials.filter(
      r => r.suite === t.suite && r.agent === t.host && r.name === t.name && !r.error && !r.incompleteReason,
    )
    if (t.suite !== 'status') {
      const cand = mine.filter(r => r.arm === 'candidate')
      const ctrl = mine.filter(r => r.arm === 'control')
      out.push({
        suite: t.suite,
        host: t.host,
        name: t.name,
        candFails: cand.filter(r => r.failed.length > 0).length,
        candN: cand.length,
        ctrlFails: ctrl.filter(r => r.failed.length > 0).length,
        ctrlN: ctrl.length,
      })
      continue
    }

    const candRuns = mine.filter(r => r.arm === 'candidate' && r.steps)
    const ctrlRuns = mine.filter(r => r.arm === 'control' && r.steps)
    const strata = new Map<string, CaseCounts>()

    const recordRun = (tr: CompareTrial, arm: Arm) => {
      if (!tr.steps) return
      for (const [i, step] of tr.steps.entries()) {
        const sLabel = stepName(t.replay, i)
        const stepUntil = t.replay.steps[i]?.until
        for (const r of step.rules) {
          if (r.isHold || r.until !== null || stepUntil?.[r.rule]) continue
          const verdict = tally(r)
          if (verdict === null) continue
          const key = `${t.replay.name}::${sLabel}::${r.rule}`
          let counts = strata.get(key)
          if (!counts) {
            counts = {
              suite: 'status',
              host: t.host,
              name: key,
              candFails: 0,
              candN: candRuns.length,
              ctrlFails: 0,
              ctrlN: ctrlRuns.length,
            }
            strata.set(key, counts)
          }
          if (verdict === 'fail') {
            if (arm === 'candidate') counts.candFails++
            else counts.ctrlFails++
          }
        }
      }
    }

    for (const tr of candRuns) recordRun(tr, 'candidate')
    for (const tr of ctrlRuns) recordRun(tr, 'control')

    for (const key of [...strata.keys()].sort()) {
      const c = strata.get(key)
      if (c) out.push(c)
    }
  }
  return out
}

/**
 * Extracts per-run total fresh non-hold, non-`until` rule-step failure counts for each Status `(host, replay)`.
 * Used by `statusBlockExactP` to shuffle whole runs within each replay, preserving within-run correlation across rules
 * and steps.
 */
export function statusBlockRuns(targets: readonly TrialTarget[], trials: readonly CompareTrial[]): StatusReplayRuns[] {
  const out: StatusReplayRuns[] = []
  for (const t of targets) {
    if (t.suite !== 'status') continue
    const mine = trials.filter(
      r =>
        r.suite === 'status' && r.agent === t.host && r.name === t.name && !r.error && !r.incompleteReason && r.steps,
    )
    const runScore = (tr: CompareTrial): number => {
      let score = 0
      for (const [i, step] of (tr.steps ?? []).entries()) {
        const stepUntil = t.replay.steps[i]?.until
        for (const r of step.rules) {
          if (r.isHold || r.until !== null || stepUntil?.[r.rule]) continue
          if (tally(r) === 'fail') score++
        }
      }
      return score
    }
    const candScores = mine.filter(r => r.arm === 'candidate').map(runScore)
    const ctrlScores = mine.filter(r => r.arm === 'control').map(runScore)
    out.push({ suite: 'status', host: t.host, replay: t.name, candScores, ctrlScores })
  }
  return out
}

/** Whether any selected `(suite, host, target)` had fewer than `expectedRuns` clean trials on either arm. */
export function hasIncompleteTargets(
  targets: readonly TrialTarget[],
  trials: readonly CompareTrial[],
  expectedRuns: number,
): boolean {
  return targets.some(t => {
    const mine = trials.filter(
      r => r.suite === t.suite && r.agent === t.host && r.name === t.name && !r.error && !r.incompleteReason,
    )
    const candN = mine.filter(r => r.arm === 'candidate').length
    const ctrlN = mine.filter(r => r.arm === 'control').length
    return candN < expectedRuns || ctrlN < expectedRuns
  })
}

/**
 * Detects deterministic Status code-hold regressions by `(host, replay, step, rule)` key — never run number or
 * wording — so a hold failing in both arms across different runs never blocks falsely.
 */
export function statusHoldRegressions(replays: readonly Replay[], trials: readonly CompareTrial[]): string[] {
  const statusTrials = trials.filter(t => t.suite === 'status' && !t.error && t.steps)
  if (statusTrials.length === 0) return []
  const replayByName = new Map(replays.map(r => [r.name, r]))
  const holdKeys = (arm: Arm): Set<string> => {
    const keys = new Set<string>()
    for (const t of statusTrials) {
      if (t.arm !== arm || !t.steps) continue
      const replay = replayByName.get(t.name)
      if (!replay) continue
      for (const [i, step] of t.steps.entries()) {
        for (const r of step.rules) {
          if (r.isHold && r.failures.length > 0) {
            keys.add(`${t.agent} ${replay.name} ${stepName(replay, i)} ${r.rule}`)
          }
        }
      }
    }
    return keys
  }
  const ctrlKeys = holdKeys('control')
  return [...holdKeys('candidate')].filter(k => !ctrlKeys.has(k)).sort()
}
