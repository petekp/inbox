import type { Child, Item, Milestone, SessionStatus, Subject } from '../../types'
import { isOpen } from '../domain/status-limits'
import { isChildWorking } from './status-page-parts'

const servingOf = (m: Milestone, o: SessionStatus): Subject[] =>
  o.subjects.filter(x => x.into === null && o.serves[x.id] === m.id)

/**
 * `m` with the status its open work gives it: working while one of its open subjects is, and waits-on-other while every
 * one of them waits. Otherwise, as with only queued work open or none, it keeps the status the Status call saved, so a
 * milestone with work behind it does not read as not started.
 */
export function withStatusOfWork(m: Milestone, o: SessionStatus): Milestone {
  const openWork = isOpen(m) ? servingOf(m, o).filter(isOpen) : []
  const isAnyWorking = openWork.some(x => x.status === 'working')
  const isEveryWaiting = openWork.length > 0 && openWork.every(x => x.status === 'waits-on-other')
  if (isAnyWorking) return { ...m, status: 'working' }

  return isEveryWaiting ? { ...m, status: 'waits-on-other' } : m
}

/**
 * Whether anything runs now for `m`, a milestone that draws working: a child of its subjects works, or the session's turn
 * runs and open asks do not hold up its work. They do when each of its working subjects has one, or, with no working
 * subject, when the milestone or any subject that serves it has one.
 */
export function isWorkRunningFor(
  m: Milestone,
  o: SessionStatus,
  items: readonly Item[],
  isTurnRunning: boolean,
): boolean {
  const serving = servingOf(m, o)
  const working = serving.filter(x => x.status === 'working')
  const isHeld = (id: string) => items.some(i => o.askSubjects[i.id]?.includes(id))
  const isChildOfWork = (c: Child) => serving.some(x => x.id === c.subjectId)
  const isEveryHeld =
    working.length > 0 ? working.every(x => isHeld(x.id)) : [m.id, ...serving.map(x => x.id)].some(isHeld)

  return o.children.some(c => isChildOfWork(c) && isChildWorking(c)) || (isTurnRunning && !isEveryHeld)
}
