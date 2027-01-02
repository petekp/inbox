import type { GoalSuggestion, Milestone, SessionStatus } from '../../types'
import type { Op } from './status'
import { withoutWaitingResult } from './goal-result'
import { restatesGoal, setTypedGoal } from './status-goal-ops'
import {
  clipWords,
  DESCRIPTION_KEPT,
  IDLE_AFTER_MS,
  isOpen,
  MILESTONES_MAX,
  MILESTONES_MIN,
  NAME_KEPT,
  nameKey,
  REMOVED_KEPT,
} from './status-limits'
import { withoutLinksTo } from './status-milestone-work'
import { hasRunningGoal } from './status-next-goal'
import { withFinishedKept, withNewsSince } from './status-steps'

/** The most suggestions a Status keeps: the one the page leads with, and two more. */
export const SUGGESTIONS_MAX = 3
/** The most words the call may write as a suggestion's evidence, which draws as one line. Code cuts it only past `EVIDENCE_KEPT`. */
export const EVIDENCE_WORDS = 12
const EVIDENCE_KEPT = 20

/** A SUGGEST line as a suggestion, or null when it lacks its evidence or the steps a goal needs. */
function suggestionOf(op: Extract<Op, { kind: 'suggest' }>): GoalSuggestion | null {
  const steps = op.steps.filter((name, n, all) => all.findIndex(other => nameKey(other) === nameKey(name)) === n)
  const hasEvidence = !/^(-|none)?$/i.test(op.evidence)
  if (!hasEvidence || steps.length < MILESTONES_MIN) return null

  return {
    text: clipWords(op.text, DESCRIPTION_KEPT),
    evidence: clipWords(op.evidence, EVIDENCE_KEPT),
    steps: steps.slice(0, MILESTONES_MAX).map(name => clipWords(name, NAME_KEPT)),
  }
}

/** `o` with the suggestions an answer wrote in place of the saved ones. They stay when it wrote none that can be used, unless it says there are none. */
export function withSuggestionLines(o: SessionStatus, ops: readonly Op[]): SessionStatus {
  const lines = ops.filter(op => op.kind === 'suggest' || op.kind === 'no-suggest')
  const written = lines.flatMap(op => (op.kind === 'suggest' ? (suggestionOf(op) ?? []) : []))
  const saysNone = lines.some(op => op.kind === 'no-suggest')
  if (written.length === 0 && !saysNone) return o

  return { ...o, suggestions: written.slice(0, SUGGESTIONS_MAX) }
}

/** Whether Undo can take off the suggestion the person started. */
export const canUndoStart = (o: SessionStatus): boolean =>
  hasRunningGoal(o) && o.goalStarted !== undefined && o.goalStarted.startedAt === o.goal?.setAt

/**
 * `o` after an answer from a call that read the goal set at `readSetAt`. Once a call read the started goal, the agent's
 * work on it is on the page, so Undo ends. The suggestions then go too, since work toward a goal makes them out of date.
 */
export function withStartSettled(o: SessionStatus, readSetAt: number | null): SessionStatus {
  const { goalStarted, suggestions, ...rest } = o
  const isUndoKept = canUndoStart(o) && goalStarted?.startedAt !== readSetAt
  const areSuggestionsKept = suggestions !== undefined && suggestions.length > 0 && (isUndoKept || !hasRunningGoal(o))
  const isStartGone = goalStarted !== undefined && !isUndoKept
  const areSuggestionsGone = suggestions !== undefined && !areSuggestionsKept
  if (!isStartGone && !areSuggestionsGone) return o

  return {
    ...rest,
    ...(goalStarted && isUndoKept ? { goalStarted } : {}),
    ...(areSuggestionsKept ? { suggestions } : {}),
  }
}

/**
 * The suggestions the page offers, the strongest first: with no goal, or on a met one while no open work points to the
 * next. One that restates the met goal, a goal the person removed or a stronger suggestion is left out.
 */
export function suggestionsFor(o: SessionStatus, now: number): GoalSuggestion[] {
  const hasFreshWork = o.subjects.some(s => isOpen(s) && now - s.changedAt < IDLE_AFTER_MS)
  const isNextOpen = o.goal === null || (o.goal.metAt !== null && !hasFreshWork)
  if (!isNextOpen) return []
  const settled = [...o.removedGoals, ...(o.goal ? [o.goal.text] : [])]

  return (o.suggestions ?? []).filter(
    (s, n, all) => ![...settled, ...all.slice(0, n).map(x => x.text)].some(goal => restatesGoal(s.text, goal)),
  )
}

/** The suggestion the page offers under the name `text`. */
export const offeredSuggestion = (o: SessionStatus, text: string, now: number): GoalSuggestion | undefined =>
  suggestionsFor(o, now).find(s => s.text === text)

/** A suggestion's `steps` as the milestones of a goal set at `now`, none of them under way. */
const milestonesOf = (o: SessionStatus, steps: readonly string[], now: number): Milestone[] =>
  steps.map((name, n) => ({
    id: `m${o.nextMilestoneId + n}`,
    name,
    status: 'queued',
    text: '',
    was: null,
    changedAt: now,
    closedAt: null,
  }))

/**
 * `o` with the goal `text` the person typed at `now`. A goal they edited from the suggestion `from` takes its steps, none
 * of them under way, since nothing tells the agent to begin.
 */
export function withTypedGoal(o: SessionStatus, text: string, now: number, from?: string): SessionStatus {
  const typed = setTypedGoal(withoutUndoneGoal(o, text), text, now)
  const suggestion = from === undefined ? undefined : offeredSuggestion(o, from, now)
  const isNewGoal = typed.goal?.isAwaitingMilestones === true && typed.goal !== o.goal
  if (suggestion === undefined || typed.goal === null || !isNewGoal) return typed
  const milestones = milestonesOf(o, suggestion.steps, now)

  return withoutLinksTo(
    {
      ...withFinishedKept(typed),
      goal: { ...typed.goal, isAwaitingMilestones: false },
      milestones,
      nextMilestoneId: o.nextMilestoneId + milestones.length,
    },
    milestones,
  )
}

/** Start this at `now`: the suggestion becomes the person's goal, with its steps as milestones and the first under way. */
export function startSuggestion(o: SessionStatus, { text, steps }: GoalSuggestion, now: number): SessionStatus {
  const milestones = milestonesOf(o, steps, now).map((m, n): Milestone => (n === 0 ? { ...m, status: 'working' } : m))
  const { goal, goalRemoved, serves, askSubjects, prSubjects } = o

  return withoutLinksTo(
    {
      ...withFinishedKept(withoutWaitingResult(withoutUndoneGoal(o, text))),
      goal: {
        text,
        setAt: now,
        metAt: null,
        was: goal?.text ?? null,
        isAwaitingMilestones: false,
        source: 'typed',
      },
      goalRemoved: null,
      goalRefused: null,
      milestones,
      nextMilestoneId: o.nextMilestoneId + milestones.length,
      serves: {},
      goalStarted: { startedAt: now, goal, goalRemoved, milestones: o.milestones, serves, askSubjects, prSubjects },
    },
    milestones,
  )
}

/** Undo of Start this: what the page held before comes back, with the suggestions. */
export function undoStart(o: SessionStatus): SessionStatus {
  const { goalStarted, ...rest } = o
  if (goalStarted === undefined || o.goal === null || !canUndoStart(o)) return o
  const { startedAt: _, ...before } = goalStarted
  const subjectIds = new Set(o.subjects.map(s => s.id))
  const serves = Object.fromEntries(Object.entries(before.serves).filter(([id]) => subjectIds.has(id)))

  const undone = [...(withoutUndoneGoal(o, o.goal.text).undoneGoals ?? []), { text: o.goal.text, setAt: o.goal.setAt }]

  return {
    ...rest,
    ...before,
    milestones: withNewsSince(o, before, goalStarted.startedAt),
    serves,
    goalRefused: null,
    undoneGoals: undone.slice(-REMOVED_KEPT),
  }
}

/** Whether `text` restates a started suggestion the person took off with Undo. */
export const restatesUndoneGoal = (o: SessionStatus, text: string): boolean =>
  (o.undoneGoals ?? []).some(g => restatesGoal(text, g.text))

/** `o` once the person asked for the goal `text` again, by starting or typing it, so a call may set it. */
export function withoutUndoneGoal(o: SessionStatus, text: string): SessionStatus {
  if (!restatesUndoneGoal(o, text)) return o
  const { undoneGoals = [], ...rest } = o
  const kept = undoneGoals.filter(g => !restatesGoal(text, g.text))

  return kept.length === 0 ? rest : { ...rest, undoneGoals: kept }
}
