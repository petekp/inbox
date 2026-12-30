import type { CallKind, Milestone, SessionStatus, Subject } from '../../types'
import { NL } from './ledger-prompt'
import { keptRetryOps } from './status'
import type { Op, StatusAnswer, StatusRetry } from './status'
import { idleSubjects } from './status-children'
import { findMilestone, isRefusedGoalPart } from './status-goal-ops'
import {
  clipWords,
  findSubject,
  isFiledForLater,
  isOpen,
  MILESTONES_MAX,
  MILESTONES_MIN,
  NAME_KEPT,
  nameKey,
} from './status-limits'
import { activityAsk, activityRows, hasActivityRows, isActivityLine } from './status-retry-activity'
import { finishedForAsk, finishedForWithNoLine, isFinishedForLine, isLineFor } from './status-retry-finished'
import {
  isGoalAgainLine,
  leftOutAsk,
  leftOutMilestones,
  milestoneKey,
  unservedAsk,
  unservedMilestones,
} from './status-retry-goal'
import {
  isNameAgainLine,
  isNamingFixed,
  isSubjectNamedPart,
  subjectNameAsk,
  subjectNamedMilestones,
} from './status-retry-names'
import { applyStatus } from './status-ops'
import { NO_PRS } from './status-prs'
import type { StatusCallInput } from './status-prompt'
import { GOAL_LINE_EXAMPLE, nextGoalAsk } from './status-prompt-goal'
import { isGoalMet } from './status-goal-gate'
import { suggestAsk } from './status-prompt-suggest'
import { answersNextGoal, hasRunningGoal, isNextGoalAsked, isNextGoalDeclined } from './status-next-goal'

/** Which exchange a Status call reads. */
type StatusReads = Extract<CallKind, { call: 'status' }>['reads']

/** An open milestone, the work the answer finished for it, and the open work that still holds it open. */
type HeldMilestone = { milestone: Milestone; finished: Subject[]; holding: Subject[] }

/** The milestone `ref` names in a SET, DONE, DROP or WAS line, which names a subject first, as `applyOps` reads it. */
function milestoneRef(last: SessionStatus, after: SessionStatus, ref: string): Milestone | null {
  const isSubject = findSubject(last.subjects, ref) !== null || findSubject(after.subjects, ref) !== null

  return isSubject ? null : findMilestone(last, ref)
}

/**
 * Each milestone open in `last` and in `after` for which the answer finished some of its work, and that stays open
 * only through subjects the answer set, linked to it or opened again under it. A milestone the answer names in its own line is left
 * out: that line is the answer's judgment of it.
 */
function heldMilestones(last: SessionStatus, after: SessionStatus, ops: readonly Op[]): HeldMilestone[] {
  const isNamed = (m: Milestone) =>
    ops.some(op =>
      op.kind === 'milestone'
        ? findMilestone(last, op.name)?.id === m.id
        : (op.kind === 'set' || op.kind === 'done' || op.kind === 'drop' || op.kind === 'was') &&
          milestoneRef(last, after, op.ref)?.id === m.id,
    )
  const isSetByAnswer = (s: Subject) =>
    ops.some(op => op.kind === 'set' && findSubject(last.subjects, op.ref)?.id === s.id)
  const servedIn = (o: SessionStatus, m: Milestone) => o.subjects.filter(s => isOpen(s) && o.serves[s.id] === m.id)

  return after.milestones.flatMap(m => {
    const before = last.milestones.find(x => x.id === m.id)
    if (!before || !isOpen(before) || !isOpen(m) || isNamed(m)) return []
    const earlier = servedIn(last, before)
    const finished = earlier
      .map(s => after.subjects.find(x => x.id === s.id) ?? s)
      .filter(s => s.status === 'done' && !isFiledForLater(s))
    const holding = servedIn(after, m)
    const isPlacedByAnswer = (s: Subject) => !earlier.some(e => e.id === s.id)
    const isHeldByAnswer = holding.every(s => isPlacedByAnswer(s) || isSetByAnswer(s))

    return finished.length > 0 && holding.length > 0 && isHeldByAnswer ? [{ milestone: before, finished, holding }] : []
  })
}

function heldAsk({ milestone: m, finished, holding }: HeldMilestone): string {
  const names = (subjects: Subject[]) => subjects.map(s => s.name).join(', ')
  const stood = m.text ? `, which stood at "${m.text}",` : ''

  return `Your answer finished ${names(finished)} for ${m.id} ${m.name}${stood} and leaves ${m.id} open only through ${names(holding)}. The outcome of a milestone is what its name and where it stood say will be true. Did the exchange show that outcome came true? If it did, write DONE for ${m.id} with what came true. It is done even while a subject stays open for a follow-up fix, such as a test that broke after its work landed. Then write SERVES for ${holding.length === 1 ? `${names(holding)} if its work is not part of that outcome` : `each of ${names(holding)} whose work is not part of that outcome`}: the milestone its work is part of, with MILESTONE when none names it, or - when the goal does not need it. If the outcome still needs that work, as when a branch is still in review or still rebasing before it lands, ${m.id} is not done: write no line for it, and NO CHANGE when nothing else here asks for a line.`
}

/**
 * Whether the retry keeps `op` for a milestone in `held`: DONE or SET for the milestone, and only beside DONE for it,
 * SERVES for the open work that held it open and MILESTONE for a new milestone such a SERVES names. Work left under a
 * done milestone reads as work the milestone still needs. The question asks for no line when the outcome still needs
 * the work holding it open, so a SERVES without DONE would move work the milestone needs.
 */
function isHeldLine(
  op: Op,
  retried: readonly Op[],
  held: readonly HeldMilestone[],
  last: SessionStatus,
  after: SessionStatus,
): boolean {
  const heldBy = (ref: string) => held.find(h => milestoneRef(last, after, ref)?.id === h.milestone.id)
  if (op.kind === 'set' || op.kind === 'done') return heldBy(op.ref) !== undefined
  const closed = held.filter(h => retried.some(r => r.kind === 'done' && heldBy(r.ref) === h))
  const servesClosedWork = (r: Op) => {
    if (r.kind !== 'serves') return false
    const s = findSubject(after.subjects, r.subject)
    return s !== null && closed.some(h => h.holding.some(w => w.id === s.id))
  }
  if (op.kind === 'serves') return servesClosedWork(op)
  if (op.kind !== 'milestone' || findMilestone(after, op.name) !== null) return false
  const key = (name: string) => nameKey(clipWords(name, NAME_KEPT))

  return retried.some(
    r => servesClosedWork(r) && r.kind === 'serves' && r.milestone !== null && key(r.milestone) === key(op.name),
  )
}

const MET_BY_ANSWER_ASK =
  "Your answer met the goal, and it has no GOAL line. Does this exchange name the work that comes next, as a next step the agent recommends or the person asks for? A check the agent says it will make on finished work, such as looking at crash reports after a release, is not next work. If it names next work, write GOAL for that outcome, with a finish line. If it names no next work, as when it only finishes the met goal's work, write GOAL: -. The met goal then stays. Open work the met goal never held is no reason for a goal, and a goal never only groups unrelated work."

const isSuggestLine = (op: Op) => op.kind === 'suggest' || op.kind === 'no-suggest'

const SERVES_WITH_GOAL_ASK =
  'When you write a new GOAL, write SERVES for every open subject: the milestone its work is part of, or - when the goal does not need it.'

/**
 * The retry for an answer to the Status call that read `input` through `prompt`, or null when the answer left nothing
 * out. It asks once more for a line for each subject in <idle> the answer did not answer, for the open work
 * `finishedForWithNoLine` gives, and for the next goal when no
 * goal runs after the answer and the answer gave none, with SERVES lines that link the open work to it. When a goal ran
 * as the call read the Status, that ask also asks for the goals the page suggests, which the prompt did not. The second
 * answer's SUGGEST lines replace the first's. It keeps a
 * SERVES line only from a second answer whose GOAL code applies, so neither a `GOAL: -` nor a refused GOAL relinks the
 * met goal's work. When the answer met the goal that ran, it asks whether the exchange names the next work, and a
 * `GOAL: -` keeps the met goal. A `GOAL: -` answers the next goal only when the prompt asked for one, as it does while
 * no goal runs, so an unasked one is left out when the retry asks. It does not ask while the work is as it was when the call last answered `GOAL: -` or
 * the person removed the goal.
 * When no goal runs, the answer wrote no NEW line, and code refused its GOAL line since no open subject was outside the
 * goal, it asks for the exchange's work: nothing else tells the call, since the next prompt names a refusal only while
 * a goal runs. For the same reason, when no goal runs and code refused its GOAL line for too few milestones, it asks for
 * the line again in its form, and the second answer's goal lines replace it.
 * When a call that reads a reply, as `reads` says, finished work for an open milestone and left it open only through
 * work it linked to it or set, with no line for the milestone, it asks whether the milestone's outcome came true: the
 * call can leave it open by linking a follow-up fix to it, and code then keeps it open. A call during a turn or a
 * catch-up has no reply that says what came true.
 * When code refused a GOAL line that adds milestones to the running goal with no work, it asks for SERVES lines for
 * the work toward them, so the first answer's GOAL line applies with them, and asks only when such lines would. When
 * code refused a GOAL line because it leaves out every open milestone that holds open work, it asks for the line again
 * with those milestones named in the same words, and does not ask whether those milestones' outcomes came true. The
 * second answer's goal lines then replace the first answer's refused line and the lines for its new milestones. The
 * lines a goal ask takes, its SERVES and NEW lines included, are kept only when the whole merged answer sets the goal,
 * with the lines kept for the other asks, which apply before the GOAL line. When where it stands on a subject or
 * milestone the answer wrote says what is under way, it asks for that line again, on every call kind: such a text is
 * wrong whether or not a reply came, and a call during a turn writes it most often. When the answer added a milestone
 * under the bare name of a subject, it asks for the line that named it again. The second answer's GOAL, MILESTONE and
 * SERVES lines then replace the first's lines for that milestone only as `isNamingFixed` allows, so a second answer
 * that applies nothing leaves the first answer's lines.
 */
export function statusRetry(input: StatusCallInput, prompt: string, reads: StatusReads) {
  return (answer: StatusAnswer, text: string): StatusRetry | null => {
    const ops = answer.kind === 'ops' ? answer.ops : []
    const askIds = new Set(input.asks.map(a => a.id))
    const prs = { ...NO_PRS, open: input.prs ?? [], ended: new Set(input.endedPrs?.map(pr => pr.ref)) }
    const applied = (a: StatusAnswer) => applyStatus(input.last, a, input.now, askIds, undefined, undefined, prs)
    const isAnswered = (s: Subject) => ops.some(op => isLineFor(op, s, input.last, askIds, input.now))
    const isUnaskedNoGoal =
      !isNextGoalAsked(input.last) && ops.some(op => op.kind === 'no-goal' || op.kind === 'suggest')
    const judged: StatusAnswer = isUnaskedNoGoal
      ? { kind: 'ops', ops: ops.filter(op => op.kind !== 'no-goal' && op.kind !== 'suggest') }
      : answer
    const after = applied(judged)
    const isGoalMetByAnswer = input.last !== null && hasRunningGoal(input.last) && after !== null && isGoalMet(after)
    const isNextGoalMissing =
      after !== null && isNextGoalAsked(after) && !answersNextGoal(judged) && !isNextGoalDeclined(after, askIds)
    const isGoalWithoutWork =
      after?.goal === null &&
      after.goalRefused?.line === 'goal' &&
      after.goalRefused.why === 'no-work' &&
      !ops.some(op => op.kind === 'new')
    const firstOps = judged.kind === 'ops' ? judged.ops : []
    const refusedGoal = firstOps.find(op => op.kind === 'goal')
    const isGoalShort =
      after?.goal === null && after.goalRefused?.line === 'goal' && after.goalRefused.why === 'few-milestones'
    const unserved = unservedMilestones(input.last, after, firstOps, input.now, askIds, prs)
    const leftOut =
      unserved.length === 0 ? leftOutMilestones(input.last, after, firstOps, input.now, askIds, prs) : null
    const isLeftOut = (m: Milestone) => leftOut?.milestones.some(x => x.id === m.id) ?? false
    const held =
      reads === 'reply' && input.last && after
        ? heldMilestones(input.last, after, firstOps).filter(h => !isLeftOut(h.milestone))
        : []
    const named = leftOut === null && unserved.length === 0 ? subjectNamedMilestones(input.last, after) : []
    const finishedFor = finishedForWithNoLine(input, after, firstOps)
    const unanswered = idleSubjects(input.last, input.asks, input.now).filter(
      s => !isAnswered(s) && !finishedFor.some(w => w.id === s.id),
    )
    const activity = activityRows(input.last, after, input.now)
    const hasActivity = hasActivityRows(activity)
    const isComplete =
      unanswered.length === 0 &&
      finishedFor.length === 0 &&
      !isNextGoalMissing &&
      !isGoalWithoutWork &&
      !isGoalShort &&
      held.length === 0 &&
      named.length === 0
    if (isComplete && unserved.length === 0 && leftOut === null && !hasActivity) return null
    const idleAsk = `Your answer has no line for these subjects in <idle>: ${unanswered.map(s => `${s.id} ${s.name}`).join(', ')}. Write one line for each: DONE when its work is finished, DROP with why when it was left behind, or SET to keep it, working when this exchange works on it, queued when it is set aside to come back to in this session, or waits-on-other with what it still waits on outside the session.`
    const goalQuestion = isGoalMetByAnswer
      ? MET_BY_ANSWER_ASK
      : `After your answer no goal runs, and your answer has no GOAL line. ${nextGoalAsk(after)}`
    const isSuggestUnasked = reads !== 'mid-turn' && !isNextGoalAsked(input.last)
    const goalAsk = [
      `${goalQuestion} ${SERVES_WITH_GOAL_ASK}`,
      ...(isSuggestUnasked ? [suggestAsk(after, input.findings ?? [], input.now)] : []),
    ].join(NL)
    const workAsk = `Code refused your GOAL line: no open subject is outside the goal, so the goal has no work on the list. Write NEW for each piece of work the exchange shows, then DONE with its name for each finished piece. Write GOAL again only when work for it is still open. ${SERVES_WITH_GOAL_ASK}`
    const given = refusedGoal?.kind === 'goal' ? refusedGoal.milestones.length : 0
    const shortAsk = `Code refused your GOAL line: a goal needs ${MILESTONES_MIN} to ${MILESTONES_MAX} milestones, and code read ${given} in it. Write the GOAL line again with its milestones after a |, each as its status, its name, then where it stands: ${GOAL_LINE_EXAMPLE}. ${SERVES_WITH_GOAL_ASK}`

    const isGoalAsked = isNextGoalMissing || isGoalShort || isGoalWithoutWork
    const keepsOther = (op: Op) =>
      ((isNextGoalMissing || isGoalShort) && (op.kind === 'goal' || op.kind === 'no-goal')) ||
      (isGoalAsked && isSuggestLine(op)) ||
      (isGoalWithoutWork &&
        (op.kind === 'new' || op.kind === 'done' || op.kind === 'goal' || op.kind === 'head' || op.kind === 'link')) ||
      unanswered.some(s => isLineFor(op, s, input.last, askIds, input.now)) ||
      finishedFor.some(w => isFinishedForLine(op, w.id, input))
    const keepsHeld = (op: Op, retried: readonly Op[]) =>
      held.length > 0 && input.last !== null && after !== null && isHeldLine(op, retried, held, input.last, after)
    const unservedKeys = new Set(unserved.map(milestoneKey))
    const isToUnserved = (op: Op) =>
      op.kind === 'serves' && !!op.milestone && unservedKeys.has(milestoneKey(op.milestone))
    const keepsUnserved = (op: Op, retried: readonly Op[]) =>
      isToUnserved(op) ||
      (op.kind === 'new' &&
        retried.some(r => isToUnserved(r) && r.kind === 'serves' && milestoneKey(r.subject) === milestoneKey(op.name)))
    const keepsPlain = (op: Op, retried: readonly Op[]) =>
      keepsOther(op) || keepsHeld(op, retried) || isActivityLine(op, activity, after)
    const isGoalWork = (op: Op, retried: readonly Op[]) =>
      keepsUnserved(op, retried) ||
      (op.kind === 'serves' && (isNextGoalMissing || isGoalWithoutWork || isGoalShort)) ||
      (leftOut !== null && isGoalAgainLine(op))
    const isDropped = (op: Op) =>
      ((isGoalWithoutWork || isGoalShort) && op.kind === 'goal') ||
      (isUnaskedNoGoal && isNextGoalMissing && op.kind === 'no-goal')
    const isReplaced = (op: Op) => leftOut !== null && isRefusedGoalPart(leftOut.last, op)
    const isRenamed = (op: Op) => named.length > 0 && isSubjectNamedPart(named, op)
    const namesFixedBy = new WeakMap<readonly Op[], boolean>()
    const fixesNames = (retried: readonly Op[]) => {
      const known = namesFixedBy.get(retried)
      if (known !== undefined) return known
      const kept = ops.filter(op => !isDropped(op) && !isRenamed(op))
      const pageWith = (added: Op[]) => applied({ kind: 'ops', ops: [...kept, ...added] })
      const bare = pageWith(keptRetryOps(retried, keepsPlain))
      const fixed = pageWith(keptRetryOps(retried, (op, r) => keepsPlain(op, r) || isNameAgainLine(op)))
      const isFixed = isNamingFixed(input.last, after, { bare, fixed }, named)
      namesFixedBy.set(retried, isFixed)
      return isFixed
    }
    const goalSetBy = new WeakMap<readonly Op[], boolean>()
    const setsGoal = (retried: readonly Op[]) => {
      const known = goalSetBy.get(retried)
      if (known !== undefined) return known
      const added = keptRetryOps(retried, (op, r) => keepsPlain(op, r) || isGoalWork(op, r))
      const merged = [...ops.filter(op => !isDropped(op) && !isReplaced(op)), ...added]
      const isSet = applied({ kind: 'ops', ops: merged })?.goal?.setAt === input.now
      goalSetBy.set(retried, isSet)
      return isSet
    }

    return {
      prompt: [
        prompt,
        `<your-answer>${NL}${text}${NL}</your-answer>`,
        ...(unanswered.length > 0 ? [idleAsk] : []),
        ...(finishedFor.length > 0 ? [finishedForAsk(finishedFor)] : []),
        ...(isNextGoalMissing ? [goalAsk] : []),
        ...(isGoalWithoutWork ? [workAsk] : []),
        ...(isGoalShort ? [shortAsk] : []),
        ...held.map(heldAsk),
        ...(unserved.length > 0 ? [unservedAsk(unserved)] : []),
        ...(leftOut !== null ? [`${leftOutAsk(leftOut)} ${SERVES_WITH_GOAL_ASK}`] : []),
        ...(hasActivity ? [activityAsk(activity)] : []),
        ...(named.length > 0 ? [subjectNameAsk(named)] : []),
        'Your other lines stand. Answer with only the lines asked for here.',
      ].join(NL),
      ...(isGoalAsked || leftOut !== null || named.length > 0
        ? {
            dropFromFirst: (op: Op, retried: readonly Op[]) =>
              isDropped(op) ||
              (isGoalAsked && isSuggestLine(op) && retried.some(isSuggestLine)) ||
              (isReplaced(op) && setsGoal(retried)) ||
              (isRenamed(op) && fixesNames(retried)),
          }
        : {}),
      finishedFor,
      keeps: (op, retried) =>
        keepsPlain(op, retried) ||
        (isGoalWork(op, retried) && setsGoal(retried)) ||
        (named.length > 0 && isNameAgainLine(op) && fixesNames(retried)),
    }
  }
}
