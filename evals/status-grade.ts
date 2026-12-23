import { startSession } from './status-replay'
import type { Replay, StepResult } from './status-replay'
import { isAnswerWritten } from './status-rule-helpers'
import { RULES } from './status-rules'
import type { Reads, RuleContext, RuleResult } from './status-rules'

function isOpportunity(reads: Reads, { step, result }: RuleContext): boolean {
  if (step.call === undefined) return false
  const isFactsChanged = result.facts.changed.length > 0
  if (reads === 'quiet') return !isFactsChanged

  return isAnswerWritten(result) || (reads === 'facts' && isFactsChanged)
}

/**
 * Runs every rule on one step. `previous` is what they found at the last step with a call.
 * On an operational failure step, all semantic rules except `failure-shown` are muted; on later steps that depend on
 * that missed step (`isAfterOperationalFailure`), all rules are muted while earlier delivered steps stay intact.
 */
export function gradeStep(
  ctx: RuleContext,
  previous: RuleResult[] = [],
  isAfterOperationalFailure = false,
): RuleResult[] {
  const isOperational = ctx.result.isOperationalFailure === true
  return RULES.map(r => {
    if (isAfterOperationalFailure || (isOperational && r.id !== 'failure-shown')) {
      return {
        rule: r.id,
        property: r.property,
        failures: [],
        fresh: [],
        isOpportunity: false,
        isHold: r.isHold === true,
        until: r.until ?? null,
      }
    }
    const failures = r.failures(ctx)
    const notes = r.notes?.(ctx) ?? []
    const keyOf = r.key ?? ((f: string) => f)
    const before = new Set((previous.find(p => p.rule === r.id)?.failures ?? []).map(keyOf))

    return {
      rule: r.id,
      property: r.property,
      failures,
      fresh: failures.filter(f => !before.has(keyOf(f))),
      isOpportunity: ctx.step.call !== undefined && (r.opportunity?.(ctx) ?? isOpportunity(r.reads, ctx)),
      isHold: r.isHold === true,
      until: r.until ?? null,
      ...(notes.length > 0 ? { notes } : {}),
    }
  })
}

/** Runs every rule on each step of a replay's run, each step against the state the step before left. */
export function gradeReplay(replay: Replay, steps: StepResult[]): RuleResult[][] {
  const initial = startSession(replay)
  const start = {
    overview: initial.ledger.overview,
    facts: { ...replay.start.facts, changed: [] },
    wasStatusFailed: initial.overviewFailure != null,
  }
  let lastCalled: RuleResult[] = []
  let hadOperationalFailure = false

  return steps.map((result, n) => {
    const prev = steps[n - 1]
    const before = prev
      ? {
          overview: prev.session.ledger.overview,
          facts: prev.facts,
          wasStatusFailed: prev.isStatusFailed || prev.session.overviewFailure != null,
        }
      : start
    const step = replay.steps[n]
    if (!step) throw new Error(`missing step ${n} in replay ${replay.name}`)
    const graded = gradeStep({ step, result, before }, lastCalled, hadOperationalFailure)
    if (result.isOperationalFailure) hadOperationalFailure = true
    if (step.call && !hadOperationalFailure) lastCalled = graded
    return graded
  })
}

/** The failures that count against a run: every rule's but those that wait on a change not built yet. */
export function blockingFailures(results: RuleResult[]): RuleResult[] {
  return results.filter(r => r.until === null && r.failures.length > 0)
}

/**
 * How one rule at one step counts toward its rate: a fail when a failure first appears there, a pass when it could
 * have failed and didn't, and nothing when it could not newly fail or its only failures were already there.
 */
export function tally(r: RuleResult): 'pass' | 'fail' | null {
  if (!r.isOpportunity) return null
  if (r.fresh.length > 0) return 'fail'

  return r.failures.length > 0 ? null : 'pass'
}
