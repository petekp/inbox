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
import type { CallAnswer, ModelCall } from './status-replay'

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
      if (answer.text === null && isWithinTime) {
        const errMsg = answer.error ?? `${agent} gave no answer`
        const isOutage = isAuthOrQuotaError(errMsg)
        if (isOutage) breaker.recordFailure(agent)
        if (!isOutage && tries < callRetries) {
          await wait(retryWaitMs * (tries + 1))
          continue
        }
        abortedError = errMsg
        return infra(errMsg, callMs, answer.model ?? null)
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
