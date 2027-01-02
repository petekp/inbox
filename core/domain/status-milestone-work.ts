import type { Milestone, SessionStatus, Subject } from '../../types'
import { isFiledForLater, isOpen, MILESTONES_MAX } from './status-limits'
import { withFinishedKept } from './status-steps'
import { withWorkLinks } from './status-work-links'

/** When the subject last opened: its NEW, or the SET or NEW that last opened it again, or open work dropped into it. */
export function openedAtOf(s: Subject): number {
  return s.openedAt ?? s.createdAt
}

/** A was line stays until the person has seen it. */
export function forgetSeenWas(m: Milestone, lastLookAt: number | null): void {
  if (lastLookAt !== null && m.changedAt <= lastLookAt) m.was = null
}

/**
 * Milestone `m` kept open at `now` although its work finished. A STEP line an earlier answer wrote is then out of date,
 * so the next call closes the milestone or says what is left.
 */
function keptOpen(m: Milestone, now: number): Milestone {
  return { ...m, status: 'queued', keptOpenAt: now, changedAt: now }
}

/**
 * Closes each open milestone whose linked work closed: at least one subject is linked, every one is closed, none was
 * filed for later, one is done, and one that was open before this answer closed no earlier than the milestone last
 * changed and after any answer kept it open, as `withKeptOpenMilestones` says. Work that opened and closed in one
 * answer never closes a milestone alone, in that answer or a later one, so a side fix linked to a queued milestone
 * leaves its outcome to the Status call. A SET in the answer that closes the work does not hold it open. Filed work
 * leaves part of the outcome undone, so the Status call decides that milestone. A milestone an earlier answer opened
 * again after its work closed stays open until another linked subject closes. A milestone this closes drops its text,
 * which said what was left.
 *
 * Finished work leaves two kinds of milestone open, and only a DONE line for one closes it. In an answer that writes a
 * choice the agent made alone, as `hasChoice` says, the work may lack the part that choice left out. And a milestone
 * whose last STEP line starts with the person may still wait on them.
 */
export function withWorkDoneMilestones(o: SessionStatus, now: number, hasChoice: boolean): SessionStatus {
  let isChanged = false
  const milestones = o.milestones.map(m => {
    if (!isOpen(m)) return m
    const linked = o.subjects.filter(s => o.serves[s.id] === m.id)
    const isClosedSinceJudged = (s: Subject) => {
      const closedAt = s.closedAt ?? -Infinity
      const isOpenBeforeClosing = openedAtOf(s) < closedAt
      return isOpenBeforeClosing && closedAt >= m.changedAt && closedAt > (m.keptOpenAt ?? -Infinity)
    }
    const isWorkDone =
      linked.length > 0 &&
      linked.every(s => !isOpen(s) && !isFiledForLater(s)) &&
      linked.some(s => s.status === 'done') &&
      linked.some(isClosedSinceJudged)
    if (!isWorkDone) return m
    isChanged = true
    const isPersonNext = m.step?.who[0] === 'person'
    if (hasChoice || isPersonNext) return keptOpen(m, now)
    return { ...m, status: 'done' as const, text: '', closedAt: now, changedAt: now, was: null }
  })

  return isChanged ? { ...o, milestones } : o
}

/**
 * Marks as kept open at `now` each milestone in `setOpen`, those the answer's SET or MILESTONE lines named, when it is
 * open and the answer also moved some of its open work in `last` to another milestone or off the goal, itself or by a
 * DROP into a subject that serves another milestone or none. That answer judged the milestone after its other work closed, as a later
 * answer that sets it open again does, so work closed by now does not close it. A SET beside the DONE for its last
 * linked work moves nothing, and that work still closes it.
 */
export function withKeptOpenMilestones(
  o: SessionStatus,
  last: SessionStatus | null,
  setOpen: ReadonlySet<string>,
  now: number,
): SessionStatus {
  if (last === null || setOpen.size === 0) return o
  const servesNow = (s: Subject) => {
    const into = o.subjects.find(x => x.id === s.id)?.into ?? null
    return o.serves[into ?? s.id]
  }
  const isWorkMoved = (id: string) =>
    last.subjects.some(s => isOpen(s) && last.serves[s.id] === id && servesNow(s) !== id)
  const isKept = (m: Milestone) => setOpen.has(m.id) && isOpen(m) && isWorkMoved(m.id)
  if (!o.milestones.some(isKept)) return o

  return { ...o, milestones: o.milestones.map(m => (isKept(m) ? { ...m, keptOpenAt: now } : m)) }
}

/**
 * Opens again each done milestone an open ask in `askIds` holds up, itself or through a subject that serves it, or
 * that an open PR in `prRefs` is linked to itself. One that is open in one of `earlier`, the Status as the answer's
 * lines left it and then as the answer found it, goes back to how it stood in the first that holds it open, so a DONE
 * written while an ask or a PR holds it changes nothing. Any other opens with no text, working while some open subject serving it is working or none is open, else waiting on something
 * outside the session while some of it waits, else queued.
 */
export function withHeldMilestonesOpen(
  o: SessionStatus,
  now: number,
  askIds: ReadonlySet<string>,
  earlier: readonly SessionStatus[],
  prRefs: ReadonlySet<string>,
): SessionStatus {
  const isHeld = (m: Milestone) => {
    const ids = new Set([m.id, ...o.subjects.filter(s => o.serves[s.id] === m.id).map(s => s.id)])
    const isHeldByAsk = Object.entries(o.askSubjects).some(([ask, to]) => askIds.has(ask) && to.some(id => ids.has(id)))
    return isHeldByAsk || Object.entries(o.prSubjects).some(([ref, to]) => prRefs.has(ref) && to.includes(m.id))
  }
  const reopened = (m: Milestone): Milestone => {
    const open = earlier.flatMap(e => e.milestones.filter(x => x.id === m.id && isOpen(x)))[0]
    if (open) return { ...open }
    const work = o.subjects.filter(s => isOpen(s) && o.serves[s.id] === m.id)
    const status =
      work.length === 0 || work.some(s => s.status === 'working')
        ? 'working'
        : work.some(s => s.status === 'waits-on-other')
          ? 'waits-on-other'
          : 'queued'
    const { stillNeeds: _, isDoneByAgent: _by, ...rest } = m
    return { ...rest, status, text: '', was: null, changedAt: now, closedAt: null }
  }
  if (!o.milestones.some(m => m.status === 'done' && isHeld(m))) return o

  return { ...o, milestones: o.milestones.map(m => (m.status === 'done' && isHeld(m) ? reopened(m) : m)) }
}

/**
 * Starts each queued milestone whose linked work is under way: working while some of it is working, else waiting on
 * something outside the session. It keeps the text it had while queued, which may be empty.
 */
function withWorkStartedMilestones(o: SessionStatus, now: number): SessionStatus {
  const startedAs = (m: Milestone): 'working' | 'waits-on-other' | null => {
    if (m.status !== 'queued') return null
    const linked = o.subjects.filter(s => o.serves[s.id] === m.id)
    if (linked.some(s => s.status === 'working')) return 'working'
    return linked.some(s => s.status === 'waits-on-other') ? 'waits-on-other' : null
  }
  if (!o.milestones.some(m => startedAs(m) !== null)) return o

  return {
    ...o,
    milestones: o.milestones.map(m => {
      const status = startedAs(m)
      if (status === null) return m
      const started = { ...m }
      forgetSeenWas(started, o.lastLookAt)

      return { ...started, status, changedAt: now }
    }),
  }
}

/** Links to milestones that `milestones` no longer holds, dropped so their subjects count as not linked yet. */
export function withoutLinksTo(o: SessionStatus, milestones: readonly Milestone[]): SessionStatus {
  const ids = new Set(milestones.map(m => m.id))
  const isKept = (to: string) => to === 'none' || !/^m\d+$/.test(to) || ids.has(to)

  return {
    ...o,
    serves: Object.fromEntries(Object.entries(o.serves).filter(([, to]) => isKept(to))),
    ...withWorkLinks(o, ids => ids.filter(isKept)),
  }
}

/**
 * The goal once an answer has applied. A typed goal carries the milestones of the goal before it until an answer from a
 * call that read this goal applies: that answer keeps up to `MILESTONES_MAX` of the milestones it names in `named` and
 * has not dropped, in the order of the lines that first name them, which is its plan, and the rest go, the finished ones to the past steps. While the goal waits, the carried milestones do not count toward that limit. Until it keeps one, the goal still waits for its milestones. Otherwise each milestone whose linked work closed is
 * closed, as `withWorkDoneMilestones` says, each queued one whose linked work is under way starts, and each done one
 * that an open ask in `askIds` or an open PR in `prRefs` holds up opens again, as `withHeldMilestonesOpen` says against `saved` and then
 * `before`, the Status the answer found, also in the answer that gives a typed goal its milestones. The was line goes
 * once the person has seen it,
 * and the goal is met while every milestone that is not dropped is done. Met follows the milestones, so a milestone
 * that opens again unmeets it. `readSetAt` is when the goal the call read was set, or null when it read none: a call
 * that read an earlier goal wrote for that goal.
 */
export function settleGoal(
  saved: SessionStatus,
  now: number,
  readSetAt: number | null,
  named: ReadonlyMap<string, number>,
  askIds: ReadonlySet<string>,
  before: SessionStatus,
  prRefs: ReadonlySet<string>,
  hasChoice: boolean,
): SessionStatus {
  const g = saved.goal
  if (g === null) return saved
  const isAnswerForNewGoal = g.isAwaitingMilestones && readSetAt === g.setAt
  const isCarrying = g.isAwaitingMilestones && !isAnswerForNewGoal
  const worked = isCarrying ? saved : withWorkStartedMilestones(withWorkDoneMilestones(saved, now, hasChoice), now)
  const o = isCarrying ? worked : withHeldMilestonesOpen(worked, now, askIds, [saved, before], prRefs)
  const isSeen = o.lastLookAt !== null && g.setAt <= o.lastLookAt
  const milestones = isAnswerForNewGoal
    ? o.milestones
        .filter(m => named.has(m.id) && m.status !== 'dropped')
        .sort((x, y) => named.get(x.id)! - named.get(y.id)!)
        .slice(0, MILESTONES_MAX)
    : o.milestones
  const isAwaiting = g.isAwaitingMilestones && (!isAnswerForNewGoal || milestones.length === 0)
  const kept = milestones.filter(m => m.status !== 'dropped')
  const isMet = !isAwaiting && kept.length > 0 && kept.every(m => m.status === 'done')
  const was = isSeen ? null : g.was
  const metAt = isMet ? (g.metAt ?? now) : null
  const isSame =
    milestones.length === o.milestones.length &&
    was === g.was &&
    isAwaiting === g.isAwaitingMilestones &&
    metAt === g.metAt
  if (isSame) return o
  const finished = isAnswerForNewGoal ? withFinishedKept(o) : o
  const settled = { ...finished, milestones, goal: { ...g, was, isAwaitingMilestones: isAwaiting, metAt } }

  return isAnswerForNewGoal ? withoutLinksTo(settled, milestones) : settled
}
