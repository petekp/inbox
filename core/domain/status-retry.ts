import type { SessionStatus, Subject } from '../../types'
import { NL } from './ledger-prompt'
import type { Op, StatusAnswer, StatusRetry } from './status'
import { idleSubjects, isChildRunning } from './status-children'
import { findSubject } from './status-limits'
import { applyStatus } from './status-ops'
import type { StatusCallInput } from './status-prompt'
import { nextGoalAsk } from './status-prompt-goal'
import { answersNextGoal, isNextGoalAsked, isNextGoalDeclined } from './status-suggest'

/**
 * Whether `op` answers for `s` when applied to `last`: it sets, closes, drops or gives a was line for it, repeats its
 * name in a NEW line, or links a running child or an open ask to it, as `idleSubjects` counts them at `now`. A line names
 * the subject `applyOps` finds for it.
 */
function isLineFor(op: Op, s: Subject, last: SessionStatus | null, askIds: ReadonlySet<string>, now: number): boolean {
  const names = (ref: string) => findSubject(last?.subjects ?? [], ref)?.id === s.id
  if (op.kind === 'set' || op.kind === 'done' || op.kind === 'drop' || op.kind === 'was') return names(op.ref)
  if (op.kind === 'new') return names(op.name)
  const isLinkable = (ref: string) =>
    askIds.has(ref) || (last?.children ?? []).some(c => c.id === ref && isChildRunning(c, now))
  if (op.kind === 'link') return isLinkable(op.ref) && names(op.subject)

  return false
}

/**
 * The retry for an answer to the Status call that read `input` through `prompt`, or null when the answer left nothing
 * out. It asks once more for a line for each subject in <idle> the answer did not answer, and for the next goal when no
 * goal runs and none is suggested after the answer, as when the answer met the goal, and the answer gave none. It does
 * not ask for the next goal while the Status holds nothing, or while the call's last `SUGGEST: -` judged the same work.
 * When no goal runs, the answer wrote no NEW line, and code refused its GOAL line since no open subject was outside the
 * goal, it asks for the exchange's work: nothing else tells the call, since the next prompt names a refusal only while a
 * goal runs.
 */
export function statusRetry(input: StatusCallInput, prompt: string) {
  return (answer: StatusAnswer, text: string): StatusRetry | null => {
    const ops = answer.kind === 'ops' ? answer.ops : []
    const askIds = new Set(input.asks.map(a => a.id))
    const isAnswered = (s: Subject) => ops.some(op => isLineFor(op, s, input.last, askIds, input.now))
    const unanswered = idleSubjects(input.last, input.asks, input.now).filter(s => !isAnswered(s))
    const after = applyStatus(input.last, answer, input.now, askIds)
    const isNextGoalMissing =
      after !== null && isNextGoalAsked(after) && !answersNextGoal(answer) && !isNextGoalDeclined(after, askIds)
    const isGoalWithoutWork =
      after?.goal === null &&
      after.goalRefused?.line === 'goal' &&
      after.goalRefused.why === 'no-work' &&
      !ops.some(op => op.kind === 'new')
    if (unanswered.length === 0 && !isNextGoalMissing && !isGoalWithoutWork) return null
    const idleAsk = `Your answer has no line for these subjects in <idle>: ${unanswered.map(s => `${s.id} ${s.name}`).join(', ')}. Write one line for each: DONE when its work is finished, DROP with why when it was left behind, or SET to keep it, working when this exchange works on it, or waits-on-other with what it still waits on outside the session.`
    const goalAsk = `After your answer no goal runs and none is suggested, and your answer has no GOAL or SUGGEST line. ${nextGoalAsk(after)}`
    const workAsk =
      'Code refused your GOAL line: no open subject is outside the goal, so the goal has no work on the list. Write NEW for each piece of work the exchange shows, then DONE with its name for each finished piece. Write GOAL again only when work for it is still open.'

    return {
      prompt: [
        prompt,
        `<your-answer>${NL}${text}${NL}</your-answer>`,
        ...(unanswered.length > 0 ? [idleAsk] : []),
        ...(isNextGoalMissing ? [goalAsk] : []),
        ...(isGoalWithoutWork ? [workAsk] : []),
        'Your other lines stand. Answer with only the lines asked for here.',
      ].join(NL),
      ...(isGoalWithoutWork ? { dropFromFirst: (op: Op) => op.kind === 'goal' } : {}),
      keeps: op =>
        (isNextGoalMissing && (op.kind === 'goal' || op.kind === 'suggest')) ||
        (isGoalWithoutWork &&
          (op.kind === 'new' ||
            op.kind === 'done' ||
            op.kind === 'goal' ||
            op.kind === 'serves' ||
            op.kind === 'head' ||
            op.kind === 'link')) ||
        unanswered.some(s => isLineFor(op, s, input.last, askIds, input.now)),
    }
  }
}
