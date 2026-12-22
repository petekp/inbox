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
import type { JudgeVerdict } from './status-judge'
import { blockingFailures } from './status-grade'
import { checkpointIssue, stepName } from './status-report'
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
        abortedError = `call budget exceeded (${budget.max} calls)`
        return infra(abortedError)
      }
      const started = Date.now()
      let answer: CallAnswer & { error?: string | null; isCut?: boolean }
      try {
        answer = await ask(prompt, system, kind)
      } catch (e) {
        answer = infra(String(e), Date.now() - started)
      }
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

type JudgeFn = (input: {
  page: string
  previous: string | null
  facts: string
}) => Promise<{ answer: string | null; verdicts: JudgeVerdict[] | null; costUsd: number | null }>

/**
 * Builds `StepRecord[]` from finished replay steps, optionally judging unmuted checkpoints. A thrown judge call is
 * caught so finished steps and their rule failures stay in the tally while the run is marked incomplete for exit 2.
 */
export async function collectStatusRecords(opts: {
  agent: Agent
  replay: Replay
  steps: StepResult[]
  graded: RuleResult[][]
  isJudging: boolean
  judge: JudgeFn
  breaker: HostCircuitBreaker
}): Promise<{
  records: StepRecord[]
  failed: string[]
  error: string | null
  incompleteReason: string | null
}> {
  const { agent, replay, steps, graded, isJudging, judge, breaker } = opts
  const records: StepRecord[] = []
  let previous: string | null = null
  let hadOpFailure = false
  let judgeError: string | null = null
  let judgeThrowAt: number | null = null
  for (const [i, s] of steps.entries()) {
    if (s.isOperationalFailure) hadOpFailure = true
    const record: StepRecord = {
      label: s.label,
      page: s.text,
      calls: s.calls,
      isStatusFailed: s.isStatusFailed,
      ...(s.isOperationalFailure ? { isOperationalFailure: true } : {}),
      rules: graded[i]!,
    }
    if (isJudging && replay.steps[i]!.checkpoint && !hadOpFailure && judgeError === null) {
      try {
        record.judge = await judge({ page: s.text, previous, facts: factsText(s.facts) })
        previous = s.text
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        judgeError = `judge failed at "${s.label}": ${msg}`
        judgeThrowAt = i
        if (agent === 'claude' && isAuthOrQuotaError(msg)) breaker.recordFailure(agent)
      }
    }
    records.push(record)
  }
  const failed = records.flatMap((r, i) =>
    blockingFailures(r.rules).map(x => `${stepName(replay, i)} ${x.rule}: ${x.failures.join('; ')}`),
  )
  const opStep = steps.find(s => s.isOperationalFailure)
  const opDetail = opStep?.calls.find(c => c.error)?.error ?? opStep?.calls.find(c => c.overLimit)?.overLimit
  const opReason = opStep ? `operational failure at "${opStep.label}"${opDetail ? `: ${opDetail}` : ''}` : null
  const checked = judgeThrowAt === null ? records : records.slice(0, judgeThrowAt)
  const issue = checkpointIssue({ ...replay, steps: replay.steps.slice(0, checked.length) }, checked, isJudging)
  const error = issue?.kind === 'invalid' ? issue.message : null
  const unreadable = issue?.kind === 'unreadable' ? issue.message : null
  const incompleteReason = [opReason, judgeError, unreadable].filter(Boolean).join('; ') || null

  return { records, failed, error, incompleteReason }
}
