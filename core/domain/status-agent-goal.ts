import type { Milestone, SessionStatus, StatusGoal } from '../../types'
import { withoutWaitingResult } from './goal-result'
import { restatesUndoneGoal, withoutUndoneGoal } from './goal-suggestions'
import { restatesGoal } from './status-goal-ops'
import { AGENT_MILESTONES_MAX, hasSameWords, nameKey, stems } from './status-limits'
import { settleGoal, withoutLinksTo } from './status-milestone-work'
import { isGoalRemovedForWork } from './status-next-goal'
import { withFinishedKept } from './status-steps'

/** The states the agent may give a milestone. */
export const AGENT_STATUSES = ['done', 'working', 'queued'] as const

/** One milestone of a `set_milestones` call. A null `id` names a new one, or one of the same name under the same goal, and a null `status` keeps the state it has. */
export type AgentMilestone = { id: string | null; name: string; status: (typeof AGENT_STATUSES)[number] | null }

/** A `set_milestones` call: the goal in the agent's words, or null to keep it, and the whole list in order. */
type AgentGoal = {
  goal: string | null
  milestones: readonly AgentMilestone[]
  remove: ReadonlySet<string>
  /** The user asked to change a goal they typed, or to have back one they removed. */
  isUserAsked: boolean
  /** The host cannot say whether the main agent or a subagent made the call. */
  isCallerUnknown: boolean
}

/** Why the call changes nothing. */
export type AgentGoalRefusal =
  | { why: 'no-goal' | 'typed' }
  /** The person removed the goal the call names or took it off with Undo, or removed any goal while the work stays as it was. */
  | { why: 'removed'; isSameGoal: boolean }
  | { why: 'unknown-id'; ids: string[] }
  /** Milestones the list leaves out that are done, under way or linked to work, and that `remove` does not name. */
  | { why: 'left-out'; milestones: Milestone[]; isSameList: boolean }

const isDropped = (m: Milestone) => m.status === 'dropped'

const matchedById = (o: SessionStatus, named: readonly AgentMilestone[]): (Milestone | null)[] =>
  named.map(n => o.milestones.find(m => m.id === n.id) ?? null)

/** The milestone the page holds for each one of the call, by the call's id, else by a name no id of the call claims. One in `remove` matches no name. */
function matched(
  o: SessionStatus,
  named: readonly AgentMilestone[],
  remove: ReadonlySet<string>,
): (Milestone | null)[] {
  const byId = matchedById(o, named)
  const claimed = new Set([...remove, ...byId.flatMap(m => (m ? [m.id] : []))])

  return named.map((n, at) => {
    const own = byId[at] ?? null
    if (own || n.id !== null) return own
    const same = o.milestones.find(m => !isDropped(m) && !claimed.has(m.id) && nameKey(m.name) === nameKey(n.name))
    if (same) claimed.add(same.id)
    return same ?? null
  })
}

function hasLinkedWork(o: SessionStatus, m: Milestone): boolean {
  const isServed = o.subjects.some(s => s.status !== 'dropped' && o.serves[s.id] === m.id)
  const links = [...Object.values(o.askSubjects), ...Object.values(o.prSubjects)]

  return isServed || links.some(ids => ids.includes(m.id))
}

/** The milestone `was` as the call names it now, or a new one with `id`. A new state drops what the old one said. */
function milestoneNow(n: AgentMilestone, was: Milestone | null, id: string, now: number): Milestone {
  const status = n.status ?? (was && !isDropped(was) ? was.status : 'queued')
  const isDoneByAgent = n.status === 'done' ? { isDoneByAgent: true as const } : {}
  if (was?.status === status) return { ...was, name: n.name, ...isDoneByAgent }

  return {
    id: was?.id ?? id,
    name: n.name,
    status,
    text: '',
    was: null,
    changedAt: now,
    closedAt: status === 'done' ? now : null,
    ...isDoneByAgent,
  }
}

/** Whether the call's words name another goal than `g`, not `g` in the same words. */
const isReworded = (g: StatusGoal, text: string | null): text is string => text !== null && !hasSameWords(text, g.text)

/** Whether each text has a word the other lacks, as "Notes for iPad live" and "Notes for Android live" do. */
function swapsWords(text: string, other: string): boolean {
  const [x, y] = [stems(text), stems(other)]

  return [...x].some(w => !y.has(w)) && [...y].some(w => !x.has(w))
}

/** Why the goal may not take the call's words, or null when it may. A typed goal is the person's until it is met. */
function goalWordsRefusal(o: SessionStatus, call: AgentGoal): AgentGoalRefusal | null {
  const { goal: g } = o
  const { goal: text } = call
  if (isGoalRemovedForWork(o) && !call.isUserAsked) return { why: 'removed', isSameGoal: false }
  if (g === null && text === null) return { why: 'no-goal' }
  if (call.isUserAsked || text === null) return null
  const isTypedKept = g !== null && g.source === 'typed' && g.metAt === null
  if (isTypedKept && isReworded(g, text)) return { why: 'typed' }
  const isNewText = g === null || isReworded(g, text)
  const isRemoved = o.removedGoals.some(key => restatesGoal(text, key)) || restatesUndoneGoal(o, text)

  return isNewText && isRemoved ? { why: 'removed', isSameGoal: true } : null
}

/**
 * The Status with the goal and milestones of a `set_milestones` call at `now`, or why it changes nothing.
 *
 * The call changes the goal's own list when it keeps the goal, rewords it, or names every milestone of a goal that is
 * not met by its id. Each milestone it names, by id or by name, then keeps its id, state and linked work, and one it
 * leaves out is dropped, so the page's note of what changed names it. Another goal applies at once and starts another
 * list, which keeps only a milestone the call names by id: one of the same name is new, since "Tested" under another
 * goal is other work. The first list under a goal the person just typed is another list too, since the milestones there
 * belong to the goal before it. Words that nearly restate the goal and swap one, as "Notes for iPad live" after "Notes
 * for Android live", may be either, so that goal is another one that may not drop finished or started milestones
 * `remove` does not name. No other goal may when the host cannot say who called.
 *
 * The state the agent gives applies, and then the rules that start, close or reopen a milestone by its work, as
 * `settleGoal` says. `askIds` are the open asks and `prRefs` the open PRs that hold a milestone open.
 */
export function withAgentGoal(
  o: SessionStatus,
  call: AgentGoal,
  now: number,
  askIds: ReadonlySet<string>,
  prRefs: ReadonlySet<string>,
): SessionStatus | AgentGoalRefusal {
  const refusal = goalWordsRefusal(o, call)
  if (refusal) return refusal
  const known = new Set(o.milestones.map(m => m.id))
  const given = [...call.milestones.flatMap(m => (m.id === null ? [] : [m.id])), ...call.remove]
  const unknown = given.filter(id => !known.has(id))
  if (unknown.length > 0) return { why: 'unknown-id', ids: unknown }

  const g = o.goal
  const listedIds = new Set(call.milestones.map(m => m.id))
  const live = o.milestones.filter(m => !isDropped(m))
  const isNearlySame = g !== null && isReworded(g, call.goal) && restatesGoal(call.goal, g.text)
  const isUnclear = isNearlySame && swapsWords(call.goal ?? '', g.text)
  const isSameGoal =
    g !== null &&
    (!isReworded(g, call.goal) ||
      (isNearlySame && !isUnclear) ||
      (g.metAt === null && !g.isAwaitingMilestones && live.length > 0 && live.every(m => listedIds.has(m.id))))
  const isSameList = isSameGoal && !g.isAwaitingMilestones
  const found = isSameList ? matched(o, call.milestones, call.remove) : matchedById(o, call.milestones)
  const foundIds = new Set(found.flatMap(m => (m ? [m.id] : [])))
  const leftOut = live.filter(m => !foundIds.has(m.id) && !call.remove.has(m.id))
  const isStarted = (m: Milestone) => m.status !== 'queued' || ((isSameList || isUnclear) && hasLinkedWork(o, m))
  const isUnmetList = g !== null && g.metAt === null && !g.isAwaitingMilestones
  const kept = isSameList || ((call.isCallerUnknown || isUnclear) && isUnmetList) ? leftOut.filter(isStarted) : []
  if (kept.length > 0) return { why: 'left-out', milestones: kept, isSameList }

  let nextMilestoneId = o.nextMilestoneId
  const named = call.milestones.map((n, at) => {
    const was = found[at] ?? null
    return milestoneNow(n, was, was?.id ?? `m${nextMilestoneId++}`, now)
  })
  const dropped = isSameList
    ? o.milestones
        .flatMap(m => {
          if (foundIds.has(m.id)) return []
          const { stillNeeds: _, ...rest } = m
          return [isDropped(m) ? m : { ...rest, status: 'dropped' as const, text: '', changedAt: now, closedAt: now }]
        })
        .slice(0, AGENT_MILESTONES_MAX)
    : []
  const text = g !== null && !isReworded(g, call.goal) ? g.text : (call.goal ?? '')
  const isTypedText = g !== null && g.source === 'typed' && !isReworded(g, call.goal)
  const result = g === null ? o.resultWaiting : isSameGoal ? g.result : undefined
  const goal: StatusGoal = {
    text,
    setAt: isSameList ? g.setAt : now,
    metAt: isSameList ? g.metAt : null,
    was: isSameGoal ? g.was : (g?.text ?? null),
    isAwaitingMilestones: false,
    source: isTypedText ? 'typed' : 'agent',
    agentSetAt: now,
    ...(result === undefined ? {} : { result }),
  }
  const linked = new Set(named.map(m => m.id))
  const serves = isSameList ? o.serves : Object.fromEntries(Object.entries(o.serves).filter(([, to]) => linked.has(to)))
  const next = withoutLinksTo(
    {
      ...withFinishedKept(withoutWaitingResult(withoutUndoneGoal(o, text))),
      goal,
      goalRemoved: null,
      goalRefused: null,
      removedGoals: o.removedGoals.filter(key => !restatesGoal(text, key)),
      milestones: [...named, ...dropped],
      nextMilestoneId,
      serves,
    },
    named,
  )

  return settleGoal(next, now, null, new Map(), askIds, next, prRefs, false)
}
