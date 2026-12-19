import type { StatusCallInput } from './status-prompt'
import type { GoalRefusal, SessionStatus } from '../../types'
import { NL } from './ledger-prompt'
import { goalLeftFor, heldSubjects, lastProgressAt } from './status-goal-gate'
import { isOpen, MILESTONE_SUBJECTS, MILESTONES_MAX, MILESTONES_MIN } from './status-limits'
import { isNextGoalAsked } from './status-next-goal'
import { duration } from './text'

/** The mark on a milestone line that no open subject serves. */
const NO_OPEN_WORK = 'no open work'
/** The mark on the milestone line the work takes up after the one under way. */
const NEXT_MARK = 'next'
/** The mark on a milestone line `tooBigMilestones` names, with how many subjects serve it and how many milestones the goal has room for. */
const tooBigMark = (count: number, room: number) => `too big, ${count} subjects, room for ${room}`

/**
 * What the `<next-goal>` block asks while no goal runs. After a met goal it asks for the outcome the finished work leads
 * to as well as the open work.
 */
export function nextGoalAsk(o: SessionStatus | null): string {
  if (o?.goal?.metAt == null)
    return `No goal is set. What is the work for? Write GOAL for the outcome the subjects open after this exchange most likely lead to, with a finish line: one open fix leads to shipping it. When the open work is unrelated, write GOAL only for a piece that leads: one the person named as what they want done, or the work the reply recommends doing next. A goal that only groups unrelated work, such as "App improvements delivered" over a library bump, a test fix and a new screen, is no goal. Write GOAL: - only when no subject is open after this exchange, when the open work is unrelated and no piece of it leads, or when the only outcome the open work leads to is a goal in <removed>.`

  return `The goal is met. What is the work for next? Write GOAL for the next outcome, with a finish line: shipping or releasing what the met goal built, when that is still to come, or the outcome the subjects open after this exchange, or the next step an item in <asks> offers, lead to. Write GOAL: - only when no such outcome shows: the met goal then stays.`
}

export const GOAL_LINE_EXAMPLE =
  'GOAL: 5.2 available to everyone | done Alarm glitch gone: rings once; working Version 5.2 packaged: package signed; queued Approval granted: after the package'

/** The lines the Status call writes for the goal, after the lines it writes for subjects. */
export const GOAL_LINES = `GOAL: outcome | status name: where it stands; status name: where it stands
RETIRE: why the goal no longer fits the work
GOAL: - when <next-goal> asks and no goal fits the work
MILESTONE: status | name | where it stands
NEXT: milestone id or name
SERVES: subject id or name | milestone id or name, or - when the goal does not need it
GOAL sets the goal, with ${MILESTONES_MIN} to ${MILESTONES_MAX} milestones, in order, each written as its status, its name, then where it stands: ${GOAL_LINE_EXAMPLE}. It holds no date or time. RETIRE clears the goal and sets none. GOAL: - sets nothing. SET, DONE, DROP, WAS and LINK take a milestone's id as they take a subject's.`

/** The input blocks the goal adds, as the system text describes them. */
export const GOAL_INPUT = `- <goal>: the outcome the session's work is for, when one is set. It says (typed) when the person typed it, (met) when every milestone is done, (just set) when the person just typed it, so the milestones shown still belong to the goal before it, and (no work for 2h) once none of its work is open and nothing has moved it for that long. A second line says when code refused the last answer's GOAL or RETIRE line, and why. Fix the cause before writing that line again.
- <milestones>: the outcomes the goal needs, in the plan's order, one per line: id | status | name | where it stands, then its marks: ${NEXT_MARK} on the queued milestone the work takes up next, ${NO_OPEN_WORK} when no open subject serves it, and ${tooBigMark(9, 2)} when it holds too much work for one outcome and the goal can take 2 more milestones.
- <removed>: goals the person removed, as their key words, one per line
- <next-goal>: there when no goal runs, to ask for the goal
- While a goal is set, each line in <subjects> ends with the milestone the subject serves, - when the goal does not need it, or ? when it is not linked yet.`

const milestonesAreOutcomes = (doneRule: string) =>
  `A milestone is an outcome the goal needs, never a task or a step: "Agenda view added", not "Add the agenda view". The milestones cover every outcome the goal names, a release or version included, and nothing it does not need: "Agenda view in 5.3" needs one for the agenda view and one for 5.3 published. Work the goal does not need gets no milestone. Subjects that only together reach one of those outcomes serve one milestone, as a calendar view and its reminders both serve "Calendar works" in "Calendar in 5.2": never write a milestone for each. Never give a milestone the bare name of a subject: its name says what is true once all its work is done, as "Agenda cached" for the subject "Agenda caching". A milestone's name and where it stands follow a subject's rules. Code starts a milestone when its linked work starts and closes it when all that work is done. ${doneRule} Write SET, DONE, DROP or WAS for one by its id when where it stands changed, and SET to open it again when part of it still has work left, with NEW for that work. Write MILESTONE for an outcome the goal now needs that none covers. Never write a count: code counts what is done.`

const FOLLOW_UPS_OUTSIDE_MILESTONES_ARE_OUTCOMES = milestonesAreOutcomes(
  `When the exchange shows a milestone's outcome happened, write DONE for it. A follow-up fix belongs to the outcome that still needs it, or under Other work.`,
)

/**
 * The goal's rules, each a separate part, so a copy of the system text without one can test whether a case needs it.
 * The parts read in this order.
 */
export const GOAL_PARTS = {
  'goal-inferred': `Write GOAL when no goal is set, or <goal> says met, for the outcome the open work most likely leads to. The person may name it, or the open subjects, the agent's plan or an ask's reason lead to it. After a met goal it may be the next outcome the finished work leads to, such as shipping what the goal built, before that work starts. Write your best guess rather than wait: the person can edit or remove it, and a close guess serves them better than no goal. Check this on every exchange against <subjects> and <asks>, so an exchange that is only chat does not hide a goal the open work shows. When <next-goal> is there, answer it as it asks, even after NO CHANGE. Never write GOAL from a summary of finished work.`,
  'goal-finish-line': `A goal has a finish line someone could check, such as "5.2 available to everyone" or "the agenda view ready to show". Give a direction one from the open work: "make the calendar quicker", with work on caching, becomes "Month view cached".`,
  'goal-no-work': `Write GOAL: - while no goal is set and no subject is open, as after chat, questions the reply answered or a fix the exchange finished. A met goal stays until the next is set: write GOAL after it only for an outcome still to come, never for the one it reached.`,
  'goal-not-again': `Never write the goal in <goal> or a goal in <removed> again, in any words. A goal in <removed> is one the person took off: set no goal for the work it covered, and set one only once the work clearly changes, as when new work starts that it did not cover.`,
  'goal-typed-kept': `A goal marked (typed) is the person's: never reword, replace or retire it before it is met. Never write the goal into the head, a subject or a milestone. New work outside a typed goal's outcome is no milestone of it: write SERVES to - for that work.`,
  'goal-outcome-happened': `When the exchange shows the goal's outcome happened, as when its release shipped or its feature merged, write DONE for each open milestone, so the goal is met, and GOAL for the outcome the work leads to next, or GOAL: - when it leads to none. Never RETIRE a goal whose outcome happened.`,
  'goal-work-left': `When the work no longer moves a goal that is not typed, as when the person moved on and its subjects went stale, close those subjects with DONE or DROP, then write GOAL for what the work is for now, or RETIRE when nothing is clear. A goal marked (no work for …) had no work before this exchange, whatever its milestones say. When the exchange plans, starts or resumes its work, keep the goal and write SERVES for that work. Otherwise write RETIRE in the same answer, or GOAL when the work shows the next goal. Never replace a goal while its work is open, unless the person changed its outcome, as by cutting part of it, or named the outcome of a goal that is not typed, as a target or a release it lacks. Then write GOAL for the outcome the person gave, name each milestone it keeps again in the same words, add one for each outcome the person named that none covers, with SERVES for the work toward it, and write SERVES to - for the work of each one it leaves out. A new target or a higher bar for a done milestone is an outcome none covers: keep that milestone done and add one for the target. When a milestone is cut and the goal's words still hold, DROP that milestone instead. Other new work, or an outcome the person did not name, never makes a new goal: write MILESTONE for its outcome when the goal needs it, and SERVES to - when it does not.`,
  'milestones-are-outcomes': milestonesAreOutcomes(
    `When the exchange shows a milestone's outcome happened, write DONE for it, even while a subject that serves it stays open for a follow-up fix, such as a test that broke after its work landed.`,
  ),
  'next-milestone': `NEXT names the queued milestone the work takes up after the one under way. Write it when the plan changes which comes next, naming a milestone this answer adds by its name. Leave it out while the milestone marked ${NEXT_MARK} is right.`,
  'milestone-split': `A milestone marked too big holds more work than the person can read as one outcome: split it by theme. Write MILESTONE for each outcome its open subjects are for, such as "Agenda layout corrected", no more than the room the mark gives. Then write SERVES to move each open subject to its new milestone, or to - when the goal does not need it. Its done subjects stay with it. When none of its subjects is left open, write DONE for it, or DROP with why when none is done. A split changes milestones only, so it applies to a typed goal too.`,
  'milestone-no-work': `For a milestone marked ${NO_OPEN_WORK}, write SERVES for an open subject whose work is part of it, DONE when the exchange or the work done for it shows it done, or DROP when the goal no longer needs it. Otherwise leave a queued milestone as it is until its work starts. Never link other work just to fill it.`,
  'milestones-for-new-goal': `When <goal> says just set, the milestones shown belong to the goal before it, and each one your answer does not keep goes. Write MILESTONE, with its status, name and where it stands, for each outcome the new goal needs, so it has ${MILESTONES_MIN} to ${MILESTONES_MAX}. To keep an old one the new goal needs, write MILESTONE with its name, done when its outcome happened. A DONE line alone closes an old one, and it still goes.`,
  'serves-every-subject': `While a goal is set, write SERVES for each subject marked ? in <subjects> and each NEW subject, even when nothing else changed: the milestone its work is part of, or - when the goal does not need it. With GOAL, write SERVES for every open subject. Change a link only when what the work is for changed, or a subject under - turns out to be part of a milestone. Write LINK with a milestone id for an ask that holds up the milestone itself.`,
  'serves-in-outcome': `A subject serves a milestone only when finishing it is part of that milestone's named outcome, as a snooze correction is part of "Snooze glitch gone". Work that only happens while a milestone is open is not, and a broad name such as "Corrections done" is no home for whatever comes later: write - for it, even when nothing else serves the goal. Work the goal cannot be met without, as when the person says it has to be done first, is part of the goal even when no milestone names it: write MILESTONE for its outcome and SERVES to it. - is only for work the goal does not need.`,
  'goal-not-over-unrelated-work': `A goal never only groups unrelated work. When the open subjects are unrelated, a piece leads only when the person named it as what they want done, or the reply recommends doing it next. Write the goal for that piece, and SERVES to - for the rest. When no piece leads, write GOAL: -, even when one name could cover it all, such as "Housekeeping done".`,
} as const

export type GoalPartId = keyof typeof GOAL_PARTS

/** The goal's rules, as the list of rules in the system text, leaving out the parts in `without`. */
export function goalRules(
  without: readonly GoalPartId[],
  parts: { keepsFollowUpsOutsideDoneMilestones: boolean },
): string {
  const partText = (id: GoalPartId) =>
    id === 'milestones-are-outcomes' && parts.keepsFollowUpsOutsideDoneMilestones
      ? FOLLOW_UPS_OUTSIDE_MILESTONES_ARE_OUTCOMES
      : GOAL_PARTS[id]
  const rules = (Object.keys(GOAL_PARTS) as GoalPartId[]).filter(id => !without.includes(id)).map(partText)
  return rules.map(rule => `- ${rule}`).join(NL)
}

/** The line that says why the last GOAL or RETIRE line was refused, or null while the reason no longer holds. */
function refusedLine(o: SessionStatus, now: number): string | null {
  const r = o.goalRefused
  const g = o.goal
  if (r === null || g === null) return null
  const line = r.line.toUpperCase()
  const texts: Record<GoalRefusal['why'], () => string | null> = {
    typed: () => 'the person typed this goal, so it is theirs until it is met.',
    met: () => 'the goal is met. It stays until GOAL sets the next one.',
    'work-open': () => {
      const open = heldSubjects(o).filter(isOpen)
      const unplaced = open.filter(s => r.unplaced?.includes(s.id))
      const revise =
        r.line === 'goal'
          ? " When the person cut part of the goal's outcome or named one it lacks, write GOAL for the outcome the person gave instead: name again in the same words each milestone it keeps, add one for each outcome the person named, with SERVES for the work toward it, and write SERVES to - for the work of each milestone it leaves out."
          : ''
      if (unplaced.length > 0)
        return `it leaves this open work with no open milestone: ${unplaced.map(s => s.name).join(', ')}. If the person cut that work's milestone, write GOAL again with ${unplaced.map(s => `SERVES: ${s.id} | -`).join(' and ')} in the same answer. If that work is done, write DONE for it, then GOAL again. Else keep the goal and write no GOAL.`
      return open.length === 0
        ? null
        : `the goal's work is still open: ${open.map(s => s.name).join(', ')}. In the same answer, close that work with DONE or DROP, or write SERVES to - for work the goal does not need, then write ${line} again.${revise}`
    },
    moved: () =>
      goalLeftFor(o, now) !== null
        ? null
        : `the work has not left the goal: it moved ${duration(now - lastProgressAt(o, g))} ago. When its outcome happened, write DONE for each open milestone instead, so it is met. Else write ${line} once this line says no work for a time.`,
    'no-work': () =>
      "no open subject is outside the goal, so there is no work for a new one. Write NEW for the new goal's work in the same answer.",
    restates: () => 'it restates the goal, the goal before it, or a removed goal.',
    'few-milestones': () => `a goal needs ${MILESTONES_MIN} to ${MILESTONES_MAX} milestones.`,
  }
  const text = texts[r.why]()

  return text === null ? null : `${line} refused: ${text}`
}

/**
 * The open milestones the call is asked to split, each with how many subjects serve it, open or done: more than
 * `MILESTONE_SUBJECTS`, at least two of them open, so a split moves more than one piece of work, while the goal has room
 * for another milestone. None while a typed goal waits for its milestones, which still belong to the goal before it.
 */
export function tooBigMilestones(o: SessionStatus | null): Map<string, number> {
  const g = o?.goal
  if (!o || !g || g.isAwaitingMilestones) return new Map()
  const kept = o.milestones.filter(m => m.status !== 'dropped')
  const serving = (id: string) => o.subjects.filter(s => s.status !== 'dropped' && o.serves[s.id] === id)
  if (kept.length >= MILESTONES_MAX) return new Map()

  return new Map(
    kept.flatMap(m => {
      const work = serving(m.id)
      const hasWorkToSplit = work.filter(isOpen).length >= 2
      return isOpen(m) && work.length > MILESTONE_SUBJECTS && hasWorkToSplit ? [[m.id, work.length] as const] : []
    }),
  )
}

const PENDING_CHANGE_RULE =
  'When the person chooses a change that still needs to be made, keep its subject open under the milestone. LINK a question asking permission to apply the change to that subject. Keep the work open after approval until the agent applies the change. If the person calls it off, update the milestone to match what they still want. Once the outcome has happened, close the milestone. Link an optional follow-up question only to work it actually holds up. Say where it stands as the outcome, never the file the change edits.'

/** The rule for a chosen change that is not applied yet, while the goal has open milestones and an ask is or was open. */
export function pendingChangeRule({ last: o, asks }: StatusCallInput): string[] {
  const g = o?.goal
  if (!o || !g || g.isAwaitingMilestones || g.metAt !== null) return []
  if (!o.milestones.some(isOpen)) return []
  const hasCurrentOrPriorAsk = asks.length > 0 || Object.keys(o.askSubjects).length > 0
  return hasCurrentOrPriorAsk ? [PENDING_CHANGE_RULE] : []
}

/** The goal's input blocks at `now`: the goal and its milestones, the removed goals and the ask for the next goal. */
export function goalBlocks(o: SessionStatus | null, now: number): string[] {
  const ask = isNextGoalAsked(o) ? [`<next-goal>${NL}${nextGoalAsk(o)}${NL}</next-goal>`] : []
  if (o === null) return ask
  const g = o.goal
  const left = goalLeftFor(o, now)
  const refused = refusedLine(o, now)
  const marks = g
    ? [
        ...(g.source === 'typed' ? ['typed'] : []),
        ...(g.isAwaitingMilestones ? ['just set'] : g.metAt != null ? ['met'] : []),
        ...(left === null ? [] : [`no work for ${duration(left)}`]),
      ]
    : []
  const state = marks.length > 0 ? ` (${marks.join(', ')})` : ''
  const served = new Set(o.subjects.filter(isOpen).map(s => o.serves[s.id]))
  const next = g?.isAwaitingMilestones ? undefined : o.milestones.find(m => m.status === 'queued')
  const tooBig = tooBigMilestones(o)
  const room = MILESTONES_MAX - o.milestones.filter(m => m.status !== 'dropped').length
  const milestones = o.milestones
    .filter(m => m.status !== 'dropped')
    .map(m => {
      const isUnserved = m.status !== 'done' && !served.has(m.id)
      const serving = tooBig.get(m.id)
      const marks = [
        ...(m === next ? [NEXT_MARK] : []),
        ...(isUnserved ? [NO_OPEN_WORK] : []),
        ...(serving === undefined ? [] : [tooBigMark(serving, room)]),
      ]
      return [`${m.id} | ${m.status} | ${m.name} | ${m.text || '-'}`, ...marks].join(' | ')
    })
  const block = (tag: string, body: string) => `<${tag}>${NL}${body}${NL}</${tag}>`

  return [
    ...(g ? [block('goal', `${g.text}${state}${refused === null ? '' : `${NL}${refused}`}`)] : []),
    ...(g && milestones.length > 0 ? [block('milestones', milestones.join(NL))] : []),
    ...(o.removedGoals.length > 0 ? [block('removed', o.removedGoals.join(NL))] : []),
    ...ask,
  ]
}
