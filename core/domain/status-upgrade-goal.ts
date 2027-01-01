import type {
  GoalRefusal,
  GoalRemoved,
  GoalStarted,
  GoalSuggestion,
  Milestone,
  SessionStatus,
  StatusGoal,
  Subject,
} from '../../types'
import { savedResult } from './goal-result'
import { SUGGESTIONS_MAX } from './goal-suggestions'
import { MILESTONES_MIN, nameKey, namesOtherVersion, PAST_STEPS_KEPT, REMOVED_KEPT, STATUSES } from './status-limits'
import { openWork } from './status-next-goal'
import { stepLineOf, stillNeedsOf } from './status-upgrade-steps'
import { savedWorkLinks } from './status-work-links'

type GoalFields = Pick<
  SessionStatus,
  | 'goal'
  | 'removedGoals'
  | 'goalRemoved'
  | 'milestones'
  | 'pastSteps'
  | 'nextMilestoneId'
  | 'serves'
  | 'goalRefused'
  | 'noGoalFor'
  | 'goalRemovedFor'
  | 'suggestions'
  | 'goalStarted'
  | 'undoneGoals'
  | 'resultWaiting'
>

const REFUSAL_LINES: readonly GoalRefusal['line'][] = ['goal', 'retire']
const REFUSAL_WHYS: readonly GoalRefusal['why'][] = [
  'typed',
  'agent-set',
  'met',
  'work-open',
  'moved',
  'no-work',
  'idle-work',
  'restates',
  'few-milestones',
]

/** A saved refusal, or null for none or one wrongly shaped. */
function goalRefusedOf(saved: unknown): GoalRefusal | null {
  const r = saved as Partial<Record<keyof GoalRefusal, unknown>> | null
  const line = REFUSAL_LINES.find(x => x === r?.line)
  const why = REFUSAL_WHYS.find(x => x === r?.why)
  const unplaced = Array.isArray(r?.unplaced) ? r.unplaced.filter(id => typeof id === 'string') : []

  return line && why ? { line, why, ...(unplaced.length > 0 ? { unplaced } : {}) } : null
}

function time(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/**
 * The goal a saved Status holds. Only an object is a goal: an earlier build saved a string `goal` that the model
 * wrote, and that loads as the head, never as a goal. A goal saved before goals had a source loads as inferred, since
 * most came from the call's proposals, except one waiting for its milestones: only a typed goal waits.
 */
function goalOf(saved: unknown): StatusGoal | null {
  const g = saved as Partial<Record<keyof StatusGoal, unknown>> | null
  const text = nonEmpty(g?.text)
  const setAt = time(g?.setAt)
  if (typeof saved !== 'object' || text === null || setAt === null) return null

  const isAwaitingMilestones = g?.isAwaitingMilestones === true
  const isTyped = g?.source === 'typed' || (g?.source !== 'inferred' && g?.source !== 'agent' && isAwaitingMilestones)
  const agentSetAt = time(g?.agentSetAt)
  const releasedSetAt = time(g?.releasedSetAt)
  const editedFrom = nonEmpty(g?.editedFrom)
  const result = savedResult(g?.result)
  const isAgentGoal = g?.source === 'agent' && agentSetAt !== null

  return {
    text,
    setAt,
    metAt: time(g?.metAt),
    was: nonEmpty(g?.was),
    isAwaitingMilestones,
    source: isTyped ? 'typed' : isAgentGoal ? 'agent' : 'inferred',
    ...(agentSetAt === null ? {} : { agentSetAt }),
    ...(agentSetAt !== null && g?.isAgentToldLeft === true ? { isAgentToldLeft: true as const } : {}),
    ...(agentSetAt === null && releasedSetAt !== null ? { releasedSetAt } : {}),
    ...(editedFrom === null ? {} : { editedFrom }),
    ...(result === null ? {} : { result }),
  }
}

function milestoneOf(saved: unknown): Milestone | null {
  const m = saved as Partial<Record<keyof Milestone, unknown>> | null
  const status = STATUSES.find(x => x === m?.status)
  const changedAt = time(m?.changedAt)
  if (!m || typeof m.id !== 'string' || typeof m.name !== 'string' || !status || changedAt === null) return null
  const madeNextAt = time(m.madeNextAt)
  const keptOpenAt = time(m.keptOpenAt)

  return {
    id: m.id,
    name: m.name,
    status,
    text: typeof m.text === 'string' ? m.text : '',
    was: nonEmpty(m.was),
    changedAt,
    closedAt: time(m.closedAt) ?? (status === 'done' || status === 'dropped' ? changedAt : null),
    ...(madeNextAt === null ? {} : { madeNextAt }),
    ...(keptOpenAt === null ? {} : { keptOpenAt }),
    ...stepLineOf(m.step),
    ...stillNeedsOf(m.stillNeeds),
    ...(status === 'done' && m.isDoneByAgent === true ? { isDoneByAgent: true as const } : {}),
  }
}

function milestonesOf(saved: unknown): Milestone[] {
  return (Array.isArray(saved) ? saved : []).map(milestoneOf).filter((m): m is Milestone => m !== null)
}

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A removed goal Undo can bring back, or null when it is missing or wrongly shaped. */
function goalRemovedOf(saved: unknown): GoalRemoved | null {
  const r = saved as Partial<Record<keyof GoalRemoved, unknown>> | null
  const goal = goalOf(r?.goal)
  const work = goalWorkOf(r)
  if (goal === null || work === null) return null

  return { goal, removedAt: typeof r?.removedAt === 'number' ? r.removedAt : goal.setAt, ...work }
}

/** The page a started suggestion replaced, or undefined when it is missing or wrongly shaped. */
function goalStartedOf(saved: unknown): GoalStarted | undefined {
  const r = saved as Partial<Record<keyof GoalStarted, unknown>> | null | undefined
  const startedAt = time(r?.startedAt)
  const work = goalWorkOf(r)
  if (startedAt === null || work === null) return undefined

  return { startedAt, goal: goalOf(r?.goal), goalRemoved: goalRemovedOf(r?.goalRemoved), ...work }
}

/** The started suggestions Undo took off, without any that is wrongly shaped. */
function undoneGoalsOf(saved: unknown): { text: string; setAt: number }[] {
  if (!Array.isArray(saved)) return []

  return saved.flatMap((x: unknown) => {
    const r = x as { text?: unknown; setAt?: unknown } | null
    const text = nonEmpty(r?.text)
    const setAt = time(r?.setAt)

    return text === null || setAt === null ? [] : [{ text, setAt }]
  })
}

const strings = (saved: unknown): string[] =>
  Array.isArray(saved) ? saved.flatMap((x: unknown) => nonEmpty(x) ?? []) : []

function suggestionsOf(saved: unknown): GoalSuggestion[] {
  if (!Array.isArray(saved)) return []

  return saved.flatMap((x: unknown) => {
    const s = x as Partial<Record<keyof GoalSuggestion, unknown>> | null
    const text = nonEmpty(s?.text)
    const evidence = nonEmpty(s?.evidence)
    const steps = strings(s?.steps)

    return text === null || evidence === null || steps.length < MILESTONES_MIN ? [] : [{ text, evidence, steps }]
  })
}

/** The milestones a saved record of a replaced goal holds, and the links to them. Null when it is wrongly shaped. */
function goalWorkOf(saved: unknown): Pick<GoalRemoved, 'milestones' | 'serves' | 'askSubjects' | 'prSubjects'> | null {
  const r = saved as Partial<Record<keyof GoalRemoved, unknown>> | null | undefined
  if (!isStringRecord(r?.serves) || !isStringRecord(r?.askSubjects)) return null
  const serves = Object.entries(r.serves).filter((e): e is [string, string] => typeof e[1] === 'string')
  const asks = Object.entries(r.askSubjects).filter(
    (e): e is [string, string[]] => Array.isArray(e[1]) && e[1].every(x => typeof x === 'string'),
  )

  return {
    milestones: milestonesOf(r.milestones),
    serves: Object.fromEntries(serves),
    askSubjects: Object.fromEntries(asks),
    prSubjects: savedWorkLinks(r.prSubjects),
  }
}

/** The ids of the milestones a saved Status holds that are dropped. An earlier build kept links to them. */
export function droppedMilestoneIds(milestones: readonly Milestone[]): Set<string> {
  return new Set(milestones.filter(m => m.status === 'dropped').map(m => m.id))
}

/**
 * The goal's fields of a saved Status, with anything wrongly shaped left out. A Status saved before the goal loads
 * with none, so its page shows Set a goal. A link to a subject or milestone the Status no longer
 * holds, or to a dropped milestone, is dropped. A link an earlier build took from a subject to a milestone that names
 * another version, as "0.4.0 release" under "0.3.0 cut", loads as none, as the build now links it. A removed goal's
 * key is made again with the current `nameKey`, since an earlier build kept a trailing period in it. A saved proposal
 * is dropped, and the goals the person declined load as removed goals: the closest thing to a declined proposal now
 * that the call sets goals itself. A saved suggested goal is dropped too: no goal runs, so the next Status call is asked
 * for the goal and infers it from the work as it stands then. A removed goal saved without the work it stood for takes the
 * open work of the save.
 */
export function goalFields(o: Record<string, unknown>, subjects: readonly Subject[]): GoalFields {
  const milestones = milestonesOf(o.milestones)
  const dropped = droppedMilestoneIds(milestones)
  const live = new Map(milestones.filter(m => !dropped.has(m.id)).map(m => [m.id, m]))
  const names = new Map(subjects.map(s => [s.id, s.name]))
  const savedServes = typeof o.serves === 'object' && o.serves !== null ? Object.entries(o.serves) : []
  const serves = Object.fromEntries(
    savedServes
      .filter(
        (e): e is [string, string] =>
          names.has(e[0]) && typeof e[1] === 'string' && (e[1] === 'none' || live.has(e[1])),
      )
      .map(([id, to]) => {
        const milestone = live.get(to)
        return [id, milestone && namesOtherVersion(names.get(id)!, milestone.name) ? 'none' : to]
      }),
  )
  const saved = [
    ...(Array.isArray(o.declinedGoals) ? o.declinedGoals : []),
    ...(Array.isArray(o.removedGoals) ? o.removedGoals : []),
  ]
  const keys = saved.flatMap((d: unknown) => (typeof d === 'string' ? [nameKey(d)] : []))
  const removed = [...new Set(keys)].filter(key => key !== '')
  const goal = goalOf(o.goal)
  const pastSteps = milestonesOf(o.pastSteps).slice(-PAST_STEPS_KEPT)
  const suggestions = suggestionsOf(o.suggestions).slice(0, SUGGESTIONS_MAX)
  const goalStarted = goalStartedOf(o.goalStarted)
  const undoneGoals = undoneGoalsOf(o.undoneGoals).slice(-REMOVED_KEPT)
  const goalRemoved = goalRemovedOf(o.goalRemoved)
  const resultWaiting = savedResult(o.resultWaiting)
  const isRemovedUnnoted = goal === null && goalRemoved !== null
  const removedFor =
    typeof o.goalRemovedFor === 'string' ? o.goalRemovedFor : isRemovedUnnoted ? openWork(subjects) : null

  return {
    goal,
    removedGoals: removed.slice(-REMOVED_KEPT),
    goalRemoved,
    milestones,
    ...(pastSteps.length === 0 ? {} : { pastSteps }),
    nextMilestoneId: Math.max(time(o.nextMilestoneId) ?? 1, milestones.length + 1),
    serves,
    goalRefused: goalRefusedOf(o.goalRefused),
    ...(typeof o.noGoalFor === 'string' ? { noGoalFor: o.noGoalFor } : {}),
    ...(removedFor === null ? {} : { goalRemovedFor: removedFor }),
    ...(suggestions.length === 0 ? {} : { suggestions }),
    ...(goalStarted === undefined ? {} : { goalStarted }),
    ...(undoneGoals.length === 0 ? {} : { undoneGoals }),
    ...(goal !== null || resultWaiting === null ? {} : { resultWaiting }),
  }
}
