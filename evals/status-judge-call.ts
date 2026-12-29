import type { CallBudget, HostCircuitBreaker } from './eval-budget'
import { IsolationError } from './eval-errors'
import { isAuthOrQuotaError } from './eval-isolation'
import type { JudgeInput } from './status-judge'
import { readJudgeAnswer } from './status-judge-answer'
import type { JudgeReading } from './status-judge-answer'

/** What one judgment of a page left: its verdicts, or why there are none. */
export type JudgeRecord = JudgeReading & {
  answer: string | null
  /** Why the page was not judged. Null once the judge answered, readable or not. */
  error: string | null
  /** The model that answered, as the CLI names it, so an answer from a fallback model shows. */
  model: string | null
  /** The cost of every call the judgment took. */
  costUsd: number
}

type JudgeReply = { text: string | null; model?: string | null; costUsd?: number | null; error?: string | null }

type JudgeDeps = {
  ask: (input: JudgeInput) => Promise<JudgeReply>
  /** Opens on `judge` alone, so a judge that is out of quota stops no replay. */
  breaker: HostCircuitBreaker
  budget: CallBudget
  wait: (ms: number) => Promise<unknown>
}

const BREAKER_KEY = 'judge'
/** A call that ends with no answer is tried this many more times. An outage or an answer that cannot be read is not. */
const RETRIES = 2
const RETRY_WAIT_MS = 10_000

/** Judges one page. A failed call never throws: it comes back as `error`. Only an `IsolationError` stops the run. */
export function createJudge({ ask, breaker, budget, wait }: JudgeDeps): (input: JudgeInput) => Promise<JudgeRecord> {
  return async input => {
    let costUsd = 0
    const failed = (error: string): JudgeRecord => ({
      answer: null,
      verdicts: [],
      refused: [],
      error,
      model: null,
      costUsd,
    })
    for (let tries = 0; ; tries++) {
      if (breaker.isOpen(BREAKER_KEY)) return failed('the judge is out after repeated sign-in or quota failures')
      if (!budget.reserve(1)) return failed(budget.refusal)
      let reply: JudgeReply
      try {
        reply = await ask(input)
      } catch (e) {
        if (e instanceof IsolationError) throw e
        reply = { text: null, error: e instanceof Error ? e.message : String(e) }
      }
      costUsd += reply.costUsd ?? 0
      budget.spend(reply.costUsd)
      const answer = reply.text?.trim() ?? ''
      if (answer !== '') {
        breaker.recordSuccess(BREAKER_KEY)
        return { answer, ...readJudgeAnswer(answer, input), error: null, model: reply.model ?? null, costUsd }
      }
      const why = reply.error ?? 'the reply was empty'
      if (isAuthOrQuotaError(why)) {
        breaker.recordFailure(BREAKER_KEY)
        return failed(why)
      }
      if (tries >= RETRIES) return failed(why)
      await wait(RETRY_WAIT_MS * (tries + 1))
    }
  }
}
