import type { SessionStatus, Subject } from '../../types'
import { NL } from './ledger-prompt'
import type { Op, StatusAnswer, StatusRetry } from './status'
import { idleSubjects, isChildRunning } from './status-children'
import { findSubject } from './status-limits'
import { applyStatus } from './status-ops'
import type { StatusCallInput } from './status-prompt'
import { nextGoalAsk } from './status-prompt-goal'
import { isGoalMet } from './status-goal-gate'
import { answersNextGoal, hasRunningGoal, isNextGoalAsked, isNextGoalDeclined } from './status-next-goal'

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

const MET_BY_ANSWER_ASK =
  "Your answer met the goal, and it has no GOAL line. Does this exchange name the work that comes next, as a next step the reply recommends or the person asks for? If it does, write GOAL for that outcome, with a finish line. If it names no next work, as when it only finishes the met goal's work, write GOAL: -. The met goal then stays. A check the reply says it will make on finished work, such as looking at crash reports after a release, is not next work: write GOAL: -. Open work the met goal never held is no reason for a goal, and a goal never only groups unrelated work."

const SERVES_WITH_GOAL_ASK =
  'When you write a new GOAL, write SERVES for every open subject: the milestone its work is part of, or - when the goal does not need it.'

/**
 * The retry for an answer to the Status call that read `input` through `prompt`, or null when the answer left nothing
 * out. It asks once more for a line for each subject in <idle> the answer did not answer, and for the next goal when no
 * goal runs after the answer and the answer gave none, with SERVES lines that link the open work to it. It keeps a
 * SERVES line only from a second answer whose GOAL code applies, so neither a `GOAL: -` nor a refused GOAL relinks the
 * met goal's work. When the answer met the goal that ran, it asks whether the exchange names the next work, and a
 * `GOAL: -` keeps the met goal. A `GOAL: -` answers the next goal only when the prompt asked for one, as it does while
 * no goal runs, so an unasked one is left out when the retry asks. It does not ask while the work is as it was when the call last answered `GOAL: -` or
 * the person removed the goal.
 * When no goal runs, the answer wrote no NEW line, and code refused its GOAL line since no open subject was outside the
 * goal, it asks for the exchange's work: nothing else tells the call, since the next prompt names a refusal only while
 * a goal runs.
 */
export function statusRetry(input: StatusCallInput, prompt: string) {
  return (answer: StatusAnswer, text: string): StatusRetry | null => {
    const ops = answer.kind === 'ops' ? answer.ops : []
    const askIds = new Set(input.asks.map(a => a.id))
    const isAnswered = (s: Subject) => ops.some(op => isLineFor(op, s, input.last, askIds, input.now))
    const unanswered = idleSubjects(input.last, input.asks, input.now).filter(s => !isAnswered(s))
    const isUnaskedNoGoal = !isNextGoalAsked(input.last) && ops.some(op => op.kind === 'no-goal')
    const judged: StatusAnswer = isUnaskedNoGoal
      ? { kind: 'ops', ops: ops.filter(op => op.kind !== 'no-goal') }
      : answer
    const after = applyStatus(input.last, judged, input.now, askIds)
    const isGoalMetByAnswer = input.last !== null && hasRunningGoal(input.last) && after !== null && isGoalMet(after)
    const isNextGoalMissing =
      after !== null && isNextGoalAsked(after) && !answersNextGoal(judged) && !isNextGoalDeclined(after, askIds)
    const isGoalWithoutWork =
      after?.goal === null &&
      after.goalRefused?.line === 'goal' &&
      after.goalRefused.why === 'no-work' &&
      !ops.some(op => op.kind === 'new')
    if (unanswered.length === 0 && !isNextGoalMissing && !isGoalWithoutWork) return null
    const idleAsk = `Your answer has no line for these subjects in <idle>: ${unanswered.map(s => `${s.id} ${s.name}`).join(', ')}. Write one line for each: DONE when its work is finished, DROP with why when it was left behind, or SET to keep it, working when this exchange works on it, queued when it is set aside to come back to in this session, or waits-on-other with what it still waits on outside the session.`
    const goalQuestion = isGoalMetByAnswer
      ? MET_BY_ANSWER_ASK
      : `After your answer no goal runs, and your answer has no GOAL line. ${nextGoalAsk(after)}`
    const goalAsk = `${goalQuestion} ${SERVES_WITH_GOAL_ASK}`
    const workAsk = `Code refused your GOAL line: no open subject is outside the goal, so the goal has no work on the list. Write NEW for each piece of work the exchange shows, then DONE with its name for each finished piece. Write GOAL again only when work for it is still open. ${SERVES_WITH_GOAL_ASK}`

    const keepsOther = (op: Op) =>
      (isNextGoalMissing && (op.kind === 'goal' || op.kind === 'no-goal')) ||
      (isGoalWithoutWork &&
        (op.kind === 'new' || op.kind === 'done' || op.kind === 'goal' || op.kind === 'head' || op.kind === 'link')) ||
      unanswered.some(s => isLineFor(op, s, input.last, askIds, input.now))
    const setsGoal = (retried: readonly Op[]) => {
      const added = retried.filter(op => op.kind !== 'serves' && keepsOther(op))
      if (!added.some(op => op.kind === 'goal')) return false
      const first = judged.kind === 'ops' ? judged.ops : []
      const o = applyStatus(input.last, { kind: 'ops', ops: [...first, ...added] }, input.now, askIds)
      return o?.goal?.setAt === input.now
    }

    return {
      prompt: [
        prompt,
        `<your-answer>${NL}${text}${NL}</your-answer>`,
        ...(unanswered.length > 0 ? [idleAsk] : []),
        ...(isNextGoalMissing ? [goalAsk] : []),
        ...(isGoalWithoutWork ? [workAsk] : []),
        'Your other lines stand. Answer with only the lines asked for here.',
      ].join(NL),
      ...(isGoalWithoutWork || (isUnaskedNoGoal && isNextGoalMissing)
        ? {
            dropFromFirst: (op: Op) =>
              (isGoalWithoutWork && op.kind === 'goal') ||
              (isUnaskedNoGoal && isNextGoalMissing && op.kind === 'no-goal'),
          }
        : {}),
      keeps: (op, retried) =>
        keepsOther(op) || (op.kind === 'serves' && (isNextGoalMissing || isGoalWithoutWork) && setsGoal(retried)),
    }
  }
}
