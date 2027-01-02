import type { Milestone, SessionStatus } from '../../types'
import { canUndoStart, restatesUndoneGoal } from './goal-suggestions'
import type { Op } from './status'
import { isSetByAgent } from './status-agent-plan'
import { nameKey } from './status-limits'

const GOAL_LINES: ReadonlySet<Op['kind']> = new Set(['goal', 'retire'])
/** The lines that name only milestones. A SET, DONE, DROP, WAS or LINK line may name a subject instead. */
const MILESTONE_LINES: ReadonlySet<Op['kind']> = new Set(['milestone', 'serves', 'next', 'step'])

/** The goal and milestones a Status call read: when the goal was set, when the person removed one, and the milestones. */
export type GoalRead = { setAt: number | null; removedAt: number | null; milestones: readonly Milestone[] }

/** What changed in the goal and milestones after a Status call read them, and the lines of its answer that still apply. */
export type LateAnswer = {
  /** The call read another goal, so no line of its answer changes the goal or a milestone. */
  isOtherGoalRead: boolean
  /**
   * The agent's plan changed since the call read it, and its goal is met. No line of the answer opens the goal again:
   * the answer judged milestones the agent has since finished or removed. It may still say what a done one needs.
   */
  isMetPlanChanged: boolean
  isStale: (m: Milestone) => boolean
  applies: (op: Op) => boolean
}

/** Whether the person removed the goal after the call read the Status: the removal is not the one the call read. */
export function isRemovedSinceRead(o: SessionStatus, readRemovedAt: number | null): boolean {
  return o.goalRemoved !== null && o.goalRemoved.removedAt !== readRemovedAt
}

/**
 * How the Status `last` differs from what a call `read`. A GOAL or RETIRE line from a call that read the Status before
 * the person removed the goal changes nothing: the call judged a goal that is gone, and the next call reads the removal.
 * Nor does any line for a goal or a milestone from a call that read the Status before the agent set another goal, or
 * the person started a suggested one or took it off: a milestone it calls done was done for the goal it read. While the
 * agent holds the milestones, a line for one the call did not read, or whose name or time has changed since, changes
 * nothing, and once any has changed, been added or gone, neither does a GOAL or RETIRE line. A GOAL line for a started
 * goal the person took off changes nothing.
 */
export function lateAnswer(last: SessionStatus | null, read: GoalRead): LateAnswer {
  const isGoalRemovedSinceRead = last?.goal === null && isRemovedSinceRead(last, read.removedAt)
  const isPlannedGoalSetSinceRead =
    last !== null && (isSetByAgent(last) || canUndoStart(last)) && last.goal?.setAt !== read.setAt
  const isStartUndoneSinceRead = (last?.undoneGoals ?? []).some(
    g => read.setAt !== null && last?.goal?.setAt !== read.setAt && g.setAt >= read.setAt,
  )
  const isOtherGoalRead = isPlannedGoalSetSinceRead || isStartUndoneSinceRead
  const planned = last !== null && isSetByAgent(last) ? last.milestones : []
  const readById = new Map(read.milestones.map(m => [m.id, m]))
  const isChanged = (m: Milestone) => {
    const was = readById.get(m.id)
    return was === undefined || nameKey(was.name) !== nameKey(m.name) || was.changedAt !== m.changedAt
  }
  const staleIds = new Set(planned.filter(isChanged).map(m => m.id))
  const plannedIds = new Set(planned.map(m => m.id))
  const isReadMilestoneGone =
    planned.length > 0 && read.milestones.some(m => m.status !== 'dropped' && !plannedIds.has(m.id))
  const isPlanChanged = staleIds.size > 0 || isReadMilestoneGone
  const isMetPlanChanged = isPlanChanged && last?.goal?.metAt !== null

  return {
    isOtherGoalRead,
    isMetPlanChanged,
    isStale: m => staleIds.has(m.id),
    applies: op => {
      const isGoalLineLate = isGoalRemovedSinceRead || isOtherGoalRead || isPlanChanged
      const isMilestoneLineLate = isOtherGoalRead || isMetPlanChanged
      const setsUndoneGoal = op.kind === 'goal' && last !== null && restatesUndoneGoal(last, op.text)
      const isLate =
        (GOAL_LINES.has(op.kind) && isGoalLineLate) || (MILESTONE_LINES.has(op.kind) && isMilestoneLineLate)

      return !isLate && !setsUndoneGoal
    },
  }
}
