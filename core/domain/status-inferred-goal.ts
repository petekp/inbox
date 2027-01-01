import type { Milestone, SessionStatus, StatusGoal } from '../../types'
import { resultForNextGoal, withoutWaitingResult } from './goal-result'
import { isOpen, nameKey } from './status-limits'
import { withoutLinksTo } from './status-milestone-work'
import { withFinishedKept } from './status-steps'
import { withWorkLinks } from './status-work-links'

/**
 * The goal a GOAL line sets, with its milestones as it wrote them, each with where it stands when the line gives it.
 * Each open milestone of the goal before it that the line names again with an open status carries on into the new one
 * of that name: its open subjects, asks and PRs stay linked to it. A line that revises the goal, as `goalRevision` says,
 * also carries a done milestone it names again, and one it names again as done, with every subject linked to it, so
 * finished work stays under its milestone. While a carried milestone's status is the same and the line gives it no
 * text, it keeps where it stands and when it closed. Every other link goes. A revision judged each milestone it carries
 * after the answer's subject lines, so one it carries as open is kept open at `now`: work closed by then does not close
 * it. A new goal's milestones close as `withWorkDoneMilestones` says.
 */
export function inferredGoal(
  o: SessionStatus,
  text: string,
  named: readonly { name: string; status: Milestone['status']; text: string }[],
  now: number,
  isRevision: boolean,
): SessionStatus {
  const isCarriedFrom = (m: Pick<Milestone, 'status'>) => (isRevision ? m.status !== 'dropped' : isOpen(m))
  const earlier = (name: string) => o.milestones.find(m => isCarriedFrom(m) && nameKey(m.name) === nameKey(name))
  const carried = new Map<string, string>()
  const milestones: Milestone[] = named.map((m, n) => {
    const id = `m${o.nextMilestoneId + n}`
    const was = isCarriedFrom(m) ? earlier(m.name) : undefined
    const isSame = was !== undefined && was.status === m.status
    const isKeptOpen = isRevision && was !== undefined && isOpen(m)
    if (was) carried.set(was.id, id)
    return {
      id,
      name: m.name,
      status: m.status,
      text: m.text || (isSame ? was.text : ''),
      was: null,
      changedAt: now,
      closedAt: isOpen(m) ? null : isSame ? was.closedAt : now,
      ...(isKeptOpen ? { keptOpenAt: now } : {}),
      ...(isSame && was.stillNeeds ? { stillNeeds: was.stillNeeds } : {}),
    }
  })
  const result = resultForNextGoal(o, isRevision)
  const goal: StatusGoal = {
    text,
    setAt: now,
    metAt: null,
    was: o.goal?.text ?? null,
    isAwaitingMilestones: false,
    source: 'inferred',
    ...(result ? { result } : {}),
  }
  const serves = o.subjects.flatMap(s => {
    const to = isRevision || isOpen(s) ? carried.get(o.serves[s.id] ?? '') : undefined
    return to ? [[s.id, to] as const] : []
  })

  return withoutLinksTo(
    {
      ...withFinishedKept(withoutWaitingResult(o)),
      goal,
      goalRemoved: null,
      goalRefused: null,
      milestones,
      nextMilestoneId: o.nextMilestoneId + milestones.length,
      serves: Object.fromEntries(serves),
      ...withWorkLinks(o, ids => ids.map(id => carried.get(id) ?? id)),
    },
    milestones,
  )
}
