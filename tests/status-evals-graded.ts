import type { ModelCall, Replay } from '../evals/status-replay'
import { runReplay } from '../evals/status-replay'
import { blockingFailures, gradeReplay } from '../evals/status-grade'

export function scripted(answers: string[]): ModelCall {
  const queue = [...answers]
  let last = ''
  return async prompt => {
    if (prompt.includes('<your-answer>')) return { text: `${last}\nGOAL: -` }
    const next = queue.shift()
    if (next === undefined) throw new Error('the script ran out of answers')
    last = next
    return { text: next }
  }
}

export async function gradedRun(replay: Replay, answers: string[]) {
  const steps = await runReplay(replay, { agent: 'claude', ask: scripted(answers) })
  return gradeReplay(replay, steps).map((results, n) => ({
    step: n,
    failed: blockingFailures(results).map(r => r.rule),
  }))
}
