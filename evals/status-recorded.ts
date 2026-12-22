import { runReplay } from './status-replay'
import type { CallLog, Replay, StepResult } from './status-replay'
import type { Agent } from './model-agents'

type RecordedStep = { calls: CallLog[] }

/** Older receipts store the last attempt's limit. A second Status attempt was possible only after the host received the first answer. */
function deliveredAnswers(call: CallLog): (string | null)[] {
  if (
    !Array.isArray(call.answers) ||
    !call.answers.length ||
    call.answers.some(a => a !== null && typeof a !== 'string')
  )
    throw new Error('missing or invalid recorded answers')
  if (call.overLimit !== null && typeof call.overLimit !== 'string')
    throw new Error('missing or invalid recorded call limit')
  const limits = call.attemptLimits
  if (
    limits !== undefined &&
    (!Array.isArray(limits) ||
      limits.some(l => l !== null && typeof l !== 'string') ||
      limits.length !== call.answers.length ||
      limits.at(-1) !== call.overLimit)
  )
    throw new Error('the recorded attempt limits do not match the call')

  return call.answers.map((answer, i) => {
    const dropped = limits ? limits[i] !== null : i === call.answers.length - 1 && call.overLimit !== null
    return dropped ? null : answer
  })
}

export async function replayRecorded(
  replay: Replay,
  agent: Agent,
  recorded: RecordedStep[],
  hash?: (text: string) => string,
  requirePromptSha = false,
): Promise<StepResult[]> {
  if (recorded.length !== replay.steps.length) throw new Error('the replay has different steps')
  const pending = recorded.flatMap((step, i) =>
    step.calls.flatMap(call => {
      const fixture = replay.steps[i]?.call
      const isFixed = call.kind === 'status' && fixture?.kind === 'reply' && fixture.answer !== undefined
      if (isFixed !== (call.model === 'fixed answer')) throw new Error('the step uses a different answer source')
      if (isFixed) return []
      return deliveredAnswers(call).map((text, n) => ({ text, kind: call.kind, isRetry: n > 0 }))
    }),
  )
  let next = 0
  const steps = await runReplay(replay, {
    agent,
    clock: () => 0,
    ...(hash ? { hash } : {}),
    ask: async (_prompt, _system, kind) => {
      const attempt = pending[next++]
      const isRetry = 'isRetry' in kind && kind.isRetry
      if (!attempt || attempt.kind !== kind.call || attempt.isRetry !== isRetry)
        throw new Error('the replay asks for a different attempt')
      return { text: attempt.text }
    },
  })
  if (next !== pending.length) throw new Error('the replay left recorded answers unused')
  return steps.map((step, i) => {
    const saved = recorded[i]
    if (!saved || saved.calls.length !== step.calls.length) throw new Error('the step made different calls')
    const calls = step.calls.map((call, n) => {
      const original = saved.calls[n]
      if (!original || original.kind !== call.kind) throw new Error('the step made a different call')
      const sent = deliveredAnswers(original)
      if (sent.length !== call.answers.length || sent.some((answer, j) => answer !== call.answers[j]))
        throw new Error('the step received different answers')
      if (hash) {
        if (requirePromptSha && typeof original.promptSha !== 'string')
          throw new Error('the step is missing promptSha while other calls recorded it')
        if (original.promptSha && call.promptSha && original.promptSha !== call.promptSha)
          throw new Error('the step sent a different prompt (promptSha mismatch)')
      }
      return call.kind === 'status' ? { ...original, appliedStatus: call.appliedStatus } : original
    })
    return { ...step, calls }
  })
}
