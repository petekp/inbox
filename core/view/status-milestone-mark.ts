import type { Item, Milestone, SessionStatus, Subject } from '../../types'
import { isOpen } from '../domain/status-limits'
import { isChildWorking } from './status-page-parts'

const servingOf = (m: Milestone, o: SessionStatus): Subject[] =>
  o.subjects.filter(x => x.into === null && o.serves[x.id] === m.id)

/** Whether a child of any subject that serves `m` works, closed ones too, since the page draws it under `m`. */
const isChildWorkingFor = (m: Milestone, o: SessionStatus): boolean => {
  const serving = servingOf(m, o)

  return o.children.some(c => isChildWorking(c) && serving.some(x => x.id === c.subjectId))
}

/**
 * `m` with the status its work gives it while it is open: working while a child of its subjects works or one of its open
 * subjects is working, and waits-on-other while every open subject waits. A milestone saved as queued also waits while
 * any of them does, since it has started. Otherwise, as with only queued work open or none, it keeps the status the
 * Status call saved, so a milestone with work behind it does not read as not started.
 */
export function withStatusOfWork(m: Milestone, o: SessionStatus): Milestone {
  if (!isOpen(m)) return m
  const openWork = servingOf(m, o).filter(isOpen)
  const isWaiting = (x: Subject) => x.status === 'waits-on-other'
  const isAnyWorking = isChildWorkingFor(m, o) || openWork.some(x => x.status === 'working')
  const isEveryWaiting = openWork.length > 0 && openWork.every(isWaiting)
  const hasStartedByWaiting = m.status === 'queued' && openWork.some(isWaiting)
  if (isAnyWorking) return { ...m, status: 'working' }

  return isEveryWaiting || hasStartedByWaiting ? { ...m, status: 'waits-on-other' } : m
}

/**
 * Whether anything runs now for `m`, a milestone that draws working: a child of its subjects works, or the session's turn
 * runs and may be at work on it. The turn is while a working subject has no open ask, or, with no open subject, while
 * no open ask names the milestone or its work. With open work and none of it working, the turn is on something else.
 */
export function isWorkRunningFor(
  m: Milestone,
  o: SessionStatus,
  items: readonly Item[],
  isTurnRunning: boolean,
): boolean {
  const serving = servingOf(m, o)
  const isHeld = (id: string) => items.some(i => o.askSubjects[i.id]?.includes(id))
  const isWorkFree = serving.some(x => x.status === 'working' && !isHeld(x.id))
  const isOnlyMilestoneFree = !serving.some(isOpen) && ![m.id, ...serving.map(x => x.id)].some(isHeld)

  return isChildWorkingFor(m, o) || (isTurnRunning && (isWorkFree || isOnlyMilestoneFree))
}
