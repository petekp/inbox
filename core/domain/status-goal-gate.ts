import type { GoalRefusal, Milestone, SessionStatus, StatusGoal, Subject } from '../../types'
import { hasAgentPlan, withoutAgentToldLeft } from './status-agent-plan'
import { isChildRunning } from './status-children'
import {
  GOAL_HELD_MS,
  GOAL_LEFT_MS,
  GOAL_LEFT_SUBJECTS,
  hasSameWords,
  isFiledForLater,
  isOpen,
  nameKey,
  namesOtherVersion,
} from './status-limits'
import { openedAtOf } from './status-milestone-work'

/** The subjects linked to one of the goal's open milestones: the work the goal still holds. A done milestone holds nothing. */
function heldSubjects(o: SessionStatus): Subject[] {
  const open = new Set(o.milestones.filter(isOpen).map(m => m.id))

  return o.subjects.filter(s => open.has(o.serves[s.id] ?? ''))
}

/**
 * When the goal last moved forward: when it was set, a milestone that is not dropped changed, or a subject linked to
 * such a milestone was done and not filed for later. Dropping or filing work is not progress, so a goal whose last work
 * was dropped or filed counts from its last real step. Nor is a NEXT line's reorder, which leaves `changedAt` as it was.
 */
export function lastProgressAt(o: SessionStatus, g: StatusGoal): number {
  const kept = o.milestones.filter(m => m.status !== 'dropped')
  const ids = new Set(kept.map(m => m.id))
  const isDelivered = (s: Subject) => s.status === 'done' && !isFiledForLater(s)
  const done = o.subjects.flatMap(s =>
    isDelivered(s) && s.closedAt !== null && ids.has(o.serves[s.id] ?? '') ? [s.closedAt] : [],
  )

  return Math.max(g.setAt, ...kept.map(m => m.changedAt), ...done)
}

/**
 * Whether the goal is met: it holds its met time, or every milestone it keeps is done, as after a DROP in the same
 * answer closes the last open one, before `settleGoal` writes the time. A goal that still waits for its milestones is
 * not met, since the milestones it carries are the goal's before it.
 */
export function isGoalMet(o: SessionStatus): boolean {
  const g = o.goal
  if (g === null || g.isAwaitingMilestones) return false
  const kept = o.milestones.filter(m => m.status !== 'dropped')

  return g.metAt != null || (kept.length > 0 && kept.every(m => m.status === 'done'))
}

/** When the goal last moved: its last progress, the agent's last call that set its milestones, or the last change to the open work it holds. */
function lastMoveAt(o: SessionStatus, g: StatusGoal): number {
  return Math.max(
    lastProgressAt(o, g),
    g.agentSetAt ?? -Infinity,
    ...heldSubjects(o)
      .filter(isOpen)
      .map(s => s.changedAt),
  )
}

/**
 * Whether an open subject is at rest: queued or waiting outside the session, with no ask linked to it and no child
 * running for it.
 */
function isAtRest(o: SessionStatus, s: Subject, now: number): boolean {
  const isAsked = Object.values(o.askSubjects).some(ids => ids.includes(s.id))
  const isWorkedOn = o.children.some(c => c.subjectId === s.id && isChildRunning(c, now))

  return s.status !== 'working' && !isAsked && !isWorkedOn
}

/** Whether all the open work the goal holds is at rest, and no ask is linked to an open milestone. */
function isHeldWorkAtRest(o: SessionStatus, now: number): boolean {
  const open = new Set(o.milestones.filter(isOpen).map(m => m.id))
  const isMilestoneAsked = Object.values(o.askSubjects).some(ids => ids.some(id => open.has(id)))

  return (
    !isMilestoneAsked &&
    heldSubjects(o)
      .filter(isOpen)
      .every(s => isAtRest(o, s, now))
  )
}

/**
 * Whether the session moved on from the open work the goal holds: that work is at rest, nothing moved it or the goal
 * for `GOAL_HELD_MS`, and at least `GOAL_LEFT_SUBJECTS` subjects opened since then serve none of it. A dropped
 * subject does not count.
 */
function hasMovedOn(o: SessionStatus, g: StatusGoal, now: number): boolean {
  const movedAt = lastMoveAt(o, g)
  const later = o.subjects.filter(s => s.status !== 'dropped' && o.serves[s.id] === 'none' && openedAtOf(s) > movedAt)

  return now - movedAt >= GOAL_HELD_MS && later.length >= GOAL_LEFT_SUBJECTS && isHeldWorkAtRest(o, now)
}

/**
 * How long the work has left the milestones the agent set, in ms, or null while it has not or the goal is met. It is the
 * longer measure, `hasMovedOn`, so a plan stays through a pause between phases. The agent is told once, and
 * `withLeftPlanReleased` says what follows when it changes nothing.
 */
export function agentPlanLeftFor(o: SessionStatus, now: number): number | null {
  const g = o.goal
  const isRunningPlan = g !== null && hasAgentPlan(o) && !isGoalMet(o)

  return isRunningPlan && hasMovedOn(o, g, now) ? now - lastMoveAt(o, g) : null
}

/**
 * `o` at the end of a turn with a reply. Milestones the agent left unchanged, after it read that the work left them,
 * become the Status call's while the work is still away, and so does a goal the agent set. A typed goal stays typed.
 */
export function withLeftPlanReleased(o: SessionStatus, now: number): SessionStatus {
  if (o.goal?.isAgentToldLeft !== true) return o

  return agentPlanLeftFor(o, now) === null ? withoutAgentToldLeft(o) : withPlanReleased(o)
}

function withPlanReleased(o: SessionStatus): SessionStatus {
  if (o.goal?.agentSetAt === undefined) return o
  const { agentSetAt: releasedSetAt, isAgentToldLeft: _, ...goal } = o.goal

  return { ...o, goal: { ...goal, source: goal.source === 'typed' ? 'typed' : 'inferred', releasedSetAt } }
}

/**
 * Whether the answer that turned `before` into `o` at `now` moved work on the goal. One that parks a milestone, folds
 * other work away, or gives waiting or finished work only new words did not.
 */
function isWorkResumed(before: SessionStatus, o: SessionStatus, now: number): boolean {
  const kept = new Set(o.milestones.filter(m => m.status !== 'dropped').map(m => m.id))
  const statusBefore = new Map([...before.milestones, ...before.subjects].map(x => [x.id, x.status]))
  const isMoved = (x: Subject | Milestone) => {
    const isParked = x.status === 'queued' || x.status === 'dropped'
    const isReworded = x.status !== 'working' && statusBefore.get(x.id) === x.status

    return x.changedAt === now && !isParked && !isReworded
  }

  return (
    o.milestones.some(isMoved) ||
    o.subjects.some(s => isMoved(s) && kept.has(o.serves[s.id] ?? '')) ||
    !isHeldWorkAtRest(o, now)
  )
}

/**
 * The Status after an answer that `apply` writes at `now`, when `withLeftPlanReleased` released the agent's milestones
 * and no answer that read the release has applied since. Null when there are none. An answer that shows the work back on
 * them gives them back to the agent. One from a call that read them before the release, `isReadBefore`, applies as to the
 * agent's own and leaves the choice to the next.
 */
export function withReleaseSettled(
  o: SessionStatus,
  apply: (o: SessionStatus) => SessionStatus | null,
  isReadBefore: boolean,
  now: number,
): SessionStatus | null {
  if (o.goal?.releasedSetAt === undefined) return null
  const { releasedSetAt: agentSetAt, ...goal } = o.goal
  const returned = apply({ ...o, goal: { ...goal, source: goal.source === 'typed' ? 'typed' : 'agent', agentSetAt } })
  if (returned === null || isWorkResumed(o, returned, now)) return returned

  return isReadBefore ? withPlanReleased(returned) : apply({ ...o, goal })
}

/** The open subjects that hold the goal in place: all it holds, or none once the session moved on from an inferred goal. */
export function holdingSubjects(o: SessionStatus, now: number): Subject[] {
  const g = o.goal
  if (g === null || (g.source === 'inferred' && hasMovedOn(o, g, now))) return []

  return heldSubjects(o).filter(isOpen)
}

/**
 * How long the work has left the goal, in ms, or null while it has not. The work has left an inferred goal that is not
 * met when no open work holds it, as `holdingSubjects` says, and it has not moved for `GOAL_LEFT_MS`, so a goal between
 * milestones stays. So does a goal still waiting for its milestones until a Status call has read it, since that call
 * gives it milestones. A goal whose milestones are all done is met, whether or not a saved copy holds its met time. A
 * typed goal is the person's until it is met. The Status call reads this time, and a GOAL or RETIRE line may replace
 * or clear the goal while it is set.
 */
export function goalLeftFor(o: SessionStatus, now: number): number | null {
  const g = o.goal
  const isUnreadNewGoal = g !== null && g.isAwaitingMilestones && (o.lastCallReadAt ?? -Infinity) < g.setAt
  if (g === null || isUnreadNewGoal || isGoalMet(o) || g.source !== 'inferred' || holdingSubjects(o, now).length > 0)
    return null
  const left = now - lastMoveAt(o, g)

  return left >= GOAL_LEFT_MS ? left : null
}

/**
 * Whether the session holds open work for a new goal: an open subject the current goal does not hold, once the answer's
 * subject lines apply. So a fix the same answer finished gets no goal.
 */
export function hasWorkForGoal(o: SessionStatus): boolean {
  const held = new Set(heldSubjects(o).map(s => s.id))

  return o.subjects.some(s => isOpen(s) && !held.has(s.id))
}

/**
 * Whether the only open work a new goal gets is idle, as a leftover the session set aside before the last goal was met.
 * `named` are the GOAL line's milestones and `placed` the answer's SERVES lines by subject id. A subject with no SERVES
 * line keeps the open milestone it serves when the line names that one again. A goal that gets no open work is not idle:
 * it may be the next outcome, before its work starts.
 */
export function hasOnlyIdleWork(
  o: SessionStatus,
  named: readonly Pick<Milestone, 'name' | 'status'>[],
  placed: ReadonlyMap<string, string | null>,
  now: number,
): boolean {
  const open = new Set(named.filter(isOpen).map(m => nameKey(m.name)))
  const served = new Map(o.milestones.filter(isOpen).map(m => [m.id, m.name]))
  const work = o.subjects.filter(isOpen).filter(s => {
    const to = placed.has(s.id) ? placed.get(s.id) : served.get(o.serves[s.id] ?? '')
    return to != null && open.has(nameKey(to)) && !namesOtherVersion(s.name, to)
  })

  return work.length > 0 && work.every(s => isAtRest(o, s, now) && now - s.changedAt >= GOAL_HELD_MS)
}

/**
 * The open subjects a GOAL line that revises the goal leaves with no place, or null when the line does not revise it. A
 * line revises the inferred goal the answer found when the person cut part of its outcome or named one it lacks. It cuts
 * a milestone that was open when the answer started and that the answer did not finish, by leaving it out or naming it
 * dropped, or it names an open milestone the goal did not have that one of the answer's SERVES lines gives open work,
 * as a finish line the person named with the work toward it, or a new target for a done milestone. A SERVES line whose
 * subject names another version than the milestone gives it no work, since `applyGoalOp` links that subject under none.
 * It names again, with an open status, an open milestone of the goal. While the goal holds open work, that milestone
 * must hold some, and that work moves with it. While it holds none, as once the same answer finished its last work, the
 * line must add a milestone, so a rewording that renames a queued milestone is still no revision. Each other open subject the goal
 * holds needs a SERVES line in `placed`, the answer's SERVES lines by subject id. The line goes to -, or to an open
 * milestone of the goal that the GOAL line names again with an open status. A milestone new to the goal is no place.
 * The revision applies only when no subject is left with no place. So a rewording that cuts and adds no milestone is
 * not a revision. A milestone named in other words counts as cut, so its work must go to Other work.
 */
export function goalRevision(
  o: SessionStatus,
  start: SessionStatus,
  named: readonly Pick<Milestone, 'name' | 'status'>[],
  placed: ReadonlyMap<string, string | null>,
): Subject[] | null {
  const g = o.goal
  const isFound = g !== null && g.setAt === start.goal?.setAt
  if (!isFound || g.source !== 'inferred' || g.isAwaitingMilestones || isGoalMet(o)) return null
  const keys = (status: (m: Pick<Milestone, 'status'>) => boolean) =>
    new Set(named.filter(status).map(m => nameKey(m.name)))
  const kept = keys(isOpen)
  const carried = new Set(
    o.milestones
      .filter(isOpen)
      .map(m => nameKey(m.name))
      .filter(key => kept.has(key)),
  )
  const finished = keys(m => m.status === 'done')
  const had = new Set(start.milestones.filter(m => m.status !== 'dropped').map(m => nameKey(m.name)))
  const openNames = new Map(o.subjects.filter(isOpen).map(s => [s.id, s.name]))
  const isAdded = [...placed].some(([id, to]) => {
    const name = openNames.get(id)
    const isNew = to !== null && kept.has(nameKey(to)) && !had.has(nameKey(to))
    return isNew && name !== undefined && !namesOtherVersion(name, to)
  })
  const byId = new Map(o.milestones.map(m => [m.id, m]))
  const isCut = (m: Milestone) =>
    isOpen(m) && byId.get(m.id)?.status !== 'done' && !kept.has(nameKey(m.name)) && !finished.has(nameKey(m.name))
  const isCarried = (s: Subject) => carried.has(nameKey(byId.get(o.serves[s.id] ?? '')?.name ?? ''))
  const held = heldSubjects(o).filter(isOpen)
  const isContinued = held.length > 0 ? held.some(isCarried) : isAdded && carried.size > 0
  if (!(start.milestones.some(isCut) || isAdded) || !isContinued) return null

  const isPlaced = (s: Subject) => {
    const to = placed.get(s.id)
    return to === null || (to !== undefined && carried.has(nameKey(to)))
  }

  return held.filter(s => !isCarried(s) && !isPlaced(s))
}

/**
 * Why a GOAL or RETIRE line may not replace or clear the goal as `o` stands, or null when it may: a GOAL while none is
 * set or once the goal is met, and either once the work has left it. A goal the agent set stays until it is met or the
 * agent lets it go, as `withLeftPlanReleased` says.
 */
function refusalOf(o: SessionStatus, kind: GoalRefusal['line'], now: number): GoalRefusal['why'] | null {
  const g = o.goal
  if (g === null || isGoalMet(o)) return kind === 'goal' ? null : 'met'
  if (g.source === 'typed') return 'typed'
  if (g.source === 'agent') return 'agent-set'
  if (holdingSubjects(o, now).length > 0) return 'work-open'

  return goalLeftFor(o, now) === null ? 'moved' : null
}

/**
 * `o` with the open work the answer's SERVES lines, `placed` by subject id, add to an open milestone of a goal that
 * still holds open work. A name the GOAL line's milestones, `named`, also use means the new goal's milestone.
 */
export function withPlacedWork(
  o: SessionStatus,
  named: readonly Pick<Milestone, 'name'>[],
  placed: ReadonlyMap<string, string | null>,
): SessionStatus {
  if (!heldSubjects(o).some(isOpen)) return o
  const isNamed = (m: Milestone) => named.some(n => nameKey(n.name) === nameKey(m.name))
  const own = new Map(o.milestones.filter(m => isOpen(m) && !isNamed(m)).map(m => [nameKey(m.name), m.id]))
  const added = o.subjects.filter(isOpen).flatMap(s => {
    const to = placed.get(s.id) ?? ''
    const id = own.get(nameKey(to))
    return id === undefined || namesOtherVersion(s.name, to) ? [] : [[s.id, id] as const]
  })

  return { ...o, serves: { ...o.serves, ...Object.fromEntries(added) } }
}

/**
 * Whether the answer took the goal's work up: work the goal holds in `o` runs or has an ask, or an open subject or
 * milestone of the goal is new or has another status than in `start`, or the answer changed a milestone under way. New
 * words for work at rest do not count.
 */
function isWorkTakenUp(o: SessionStatus, start: SessionStatus, now: number): boolean {
  const was = new Map([...start.subjects, ...start.milestones].map(x => [x.id, x.status]))
  const open = [...heldSubjects(o), ...o.milestones].filter(isOpen)

  const isStatusNew = open.some(x => was.get(x.id) !== x.status)
  const isMilestoneMoved = o.milestones.some(m => m.status === 'working' && m.changedAt === now)

  return !isHeldWorkAtRest(o, now) || isStatusNew || isMilestoneMoved
}

/**
 * Why a GOAL or RETIRE line may not replace or clear the goal, or null when it may. The page is read as the answer's
 * earlier lines left it, in `o`, and as the answer found it, in `start`, so a DROP or DONE line in the same answer
 * never closes a gate that was open. An answer that takes the goal's work up, as `isWorkTakenUp` says, does. A goal
 * the same answer set is read only as it stands, so a RETIRE after it never clears it.
 */
export function goalRefusal(
  o: SessionStatus,
  start: SessionStatus,
  kind: GoalRefusal['line'],
  now: number,
): GoalRefusal['why'] | null {
  const why = refusalOf(o, kind, now)
  const isSameGoal = o.goal?.setAt === start.goal?.setAt
  const isTakenUp = why === 'work-open' && isWorkTakenUp(o, start, now)
  if (why === null || start === o || !isSameGoal || isTakenUp) return why

  return refusalOf(start, kind, now) === null ? null : why
}

/**
 * Whether a GOAL line advances past a met goal instead of restating it: the new goal uses different words
 * than `metGoal` and names at least one open milestone that `metMilestones` did not have (as moving from
 * "ready to merge" to "merged").
 */
export function advancesMetGoal(
  metGoal: Pick<StatusGoal, 'text'>,
  metMilestones: readonly Pick<Milestone, 'name' | 'status'>[],
  text: string,
  milestones: readonly Pick<Milestone, 'name' | 'status'>[],
): boolean {
  if (hasSameWords(text, metGoal.text)) return false
  const oldNames = new Set(metMilestones.filter(m => m.status !== 'dropped').map(m => nameKey(m.name)))

  return milestones.some(m => isOpen(m) && !oldNames.has(nameKey(m.name)))
}
