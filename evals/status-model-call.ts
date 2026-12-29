/**
 * Pure, `node:`-free Status model-call wrapper shared by `evals/status-run.ts` and deterministic unit tests.
 * Retries transient within-time transport failures up to `callRetries` times, records auth/quota outages on
 * `breaker`, enforces `budget` and `statusCallsMax`, and returns an `infraError` answer instead of throwing so
 * finished steps before an operational failure stay in the replay tally.
 */
import type { CallKind } from '../types'
import type { CallBudget, HostCircuitBreaker } from './eval-budget'
import { isAuthOrQuotaError } from './eval-isolation'
import { limitMs } from './model-agents'
import type { Agent } from './model-agents'
import { factsText } from './status-facts'
import { judgeInputText } from './status-judge'
import type { SavedJudgeInput } from './status-judge'
import { checksToAsk } from './status-judge-applies'
import { blockingFailures } from './status-grade'
import { stepName } from './status-report'
import type { StepRecord } from './status-report'
import type { CallAnswer, ModelCall, Replay, StepResult } from './status-replay'
import type { RuleResult } from './status-rules'

type RawAsk = (
  prompt: string,
  system: string,
  kind: CallKind,
) => Promise<CallAnswer & { error?: string | null; isCut?: boolean }>

type StatusCallDeps = {
  agent: Agent
  ask: RawAsk
  breaker: HostCircuitBreaker
  budget: CallBudget
  statusCalls: Record<Agent, number>
  statusCallsMax: number
  callRetries?: number
  retryWaitMs?: number
  wait: (ms: number) => Promise<unknown>
}

export function createStatusModelCall(deps: StatusCallDeps): ModelCall {
  const { agent, ask, breaker, budget, statusCalls, statusCallsMax, wait } = deps
  const callRetries = deps.callRetries ?? 2
  const retryWaitMs = deps.retryWaitMs ?? 10_000
  let abortedError: string | null = null

  const infra = (error: string, callMs = 0, model: string | null = null): CallAnswer => ({
    text: null,
    model,
    outputTokens: null,
    callMs,
    outcome: 'infraError',
    error,
  })

  return async (prompt, system, kind) => {
    if (abortedError !== null) return infra(abortedError)
    if (breaker.isOpen(agent)) {
      abortedError = `${agent} circuit breaker open after repeated auth/quota failures`
      return infra(abortedError)
    }
    for (let tries = 0; ; tries++) {
      if (kind.call === 'status' && ++statusCalls[agent] > statusCallsMax) {
        abortedError = `${agent} reached ${statusCallsMax} Status calls`
        return infra(abortedError)
      }
      if (!budget.reserve(1)) {
        abortedError = budget.refusal
        return infra(abortedError)
      }
      const started = Date.now()
      let answer: CallAnswer & { error?: string | null; isCut?: boolean }
      try {
        answer = await ask(prompt, system, kind)
      } catch (e) {
        answer = infra(String(e), Date.now() - started)
      }
      budget.spend(answer.costUsd)
      const callMs = answer.callMs ?? Date.now() - started
      const limit = limitMs(agent, kind.reads)
      const isWithinTime = callMs <= limit
      if (answer.isCut) {
        abortedError = answer.error ?? `${agent}'s reply was cut at the output cap`
        return infra(abortedError, callMs, answer.model ?? null)
      }
      if (answer.text === null) {
        const errMsg = answer.error ?? `${agent} gave no answer`
        const isOutage = isAuthOrQuotaError(errMsg)
        if (isOutage) {
          breaker.recordFailure(agent)
          abortedError = errMsg
          return infra(errMsg, callMs, answer.model ?? null)
        }
        if (isWithinTime) {
          if (tries < callRetries) {
            await wait(retryWaitMs * (tries + 1))
            continue
          }
          abortedError = errMsg
          return infra(errMsg, callMs, answer.model ?? null)
        }
      }
      if (answer.text !== null) breaker.recordSuccess(agent)
      return {
        ...answer,
        callMs,
        outcome: !isWithinTime ? (answer.text === null ? 'timeout' : 'overLimit') : 'delivered',
      }
    }
  }
}

/** What the judge reads of `step`'s page, saved so the page can be judged later. */
function judgeInputOf(step: StepResult, previous: string | null, hash: (text: string) => string): SavedJudgeInput {
  const milestoneIds = new Set((step.session.ledger.overview?.milestones ?? []).map(m => m.id))
  const facts = factsText(step.facts)
  const input = { page: step.text, previous, facts, asked: checksToAsk(step.page, milestoneIds, facts) }

  return { previous, facts, asked: input.asked, sha256: hash(judgeInputText(input)) }
}

/**
 * Builds `StepRecord[]` from finished replay steps. With `hash`, each checkpoint before an operational failure also
 * saves what the judge reads, whether or not the run judges it. No judge call runs here, so none can lose a run.
 */
export function collectStatusRecords(opts: {
  replay: Replay
  steps: StepResult[]
  graded: RuleResult[][]
  hash?: (text: string) => string
}): { records: StepRecord[]; failed: string[]; incompleteReason: string | null } {
  const { replay, steps, graded, hash } = opts
  const firstFailure = steps.findIndex(s => s.isOperationalFailure)
  const isMuted = (i: number) => firstFailure >= 0 && i >= firstFailure
  const checkpoints = steps.flatMap((_, i) => (replay.steps[i]?.checkpoint && !isMuted(i) ? [i] : []))
  const records = steps.map((s, i): StepRecord => {
    const n = checkpoints.indexOf(i)
    const previous = steps[checkpoints[n - 1] ?? -1]?.text ?? null
    return {
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
      rules: graded[i] ?? [],
      ...(hash && n >= 0 ? { judgeInput: judgeInputOf(s, previous, hash) } : {}),
    }
  })
  const failed = records.flatMap((r, i) =>
    blockingFailures(r.rules).map(x => `${stepName(replay, i)} ${x.rule}: ${x.failures.join('; ')}`),
  )
  const opStep = steps[firstFailure]
  const opDetail = opStep?.calls.find(c => c.error)?.error ?? opStep?.calls.find(c => c.overLimit)?.overLimit
  const incompleteReason = opStep ? `operational failure at "${opStep.label}"${opDetail ? `: ${opDetail}` : ''}` : null

  return { records, failed, incompleteReason }
}
