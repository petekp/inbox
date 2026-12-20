import type { SessionStatus, StatusHead, Subject } from '../../types'
import type { Op } from './status'
import { isChildRunning } from './status-children'
import { hasSameWords } from './status-goal-ops'
import { openedAtOf } from './status-milestone-work'
import { clipWords, DESCRIPTION_KEPT, isOpen, isUnderWay, NAME_KEPT, words } from './status-limits'

/** What an answer did to the work, read once its subject changes have applied at `now`. */
type AnswerWork = {
  /** The answer finished work that was under way before it, and finished none that it started. */
  isEarlierWorkFinished: boolean
  /** Work is under way after the answer: a subject is working, or the answer set one waiting. */
  isWorkUnderWay: boolean
  /** No subject is working, waiting, held up by an open ask or worked on by a running child after the answer. */
  isNothingUnderWay: boolean
  /** A running child works on an open subject after the answer. */
  isChildWorking: boolean
  /** The answer closed a subject that was open before it. */
  isOpenWorkClosed: boolean
  /** The answer closed a subject that was working or waiting before it. */
  isUnderWayWorkClosed: boolean
  /** The answer closed a subject it added. */
  isClosedWorkNew: boolean
  /** Whether the head's description names a subject the answer closed that it could be about, as `namesClosedWork` says. */
  namesClosed(head: StatusHead): boolean
  /** Whether `description` names any closed subject, by every content word of its name. */
  namesFinished(description: string): boolean
  /** Whether `text` names a subject still working, waiting or held up after the answer, by every content word of its name. */
  namesUnderWay(text: string): boolean
}

/**
 * Whether the head's description names one of the closed `subjects` by every content word of its name, counting a
 * subject only when the description could be about it: it existed when the description was written, or it was open
 * before the answer that closed it. A side fix that opened and closed in one answer after the description was written
 * does not count. A head an earlier build saved has no time, so only the second test applies to it.
 */
function namesClosedWork(subjects: readonly Subject[], head: StatusHead): boolean {
  const { describedAt } = head
  const isAbout = (s: Subject) =>
    (describedAt !== undefined && s.createdAt <= describedAt) || (s.closedAt !== null && openedAtOf(s) < s.closedAt)

  return namesAny(subjects.filter(isAbout), head.description)
}

function namesAny(subjects: readonly Subject[], description: string): boolean {
  const said = words(description)
  return subjects.some(s => {
    const name = [...words(s.name)]
    return name.length > 0 && name.every(w => said.has(w))
  })
}

function answerWork(before: readonly Subject[], o: SessionStatus, now: number): AnswerWork {
  const was = new Map(before.map(s => [s.id, s]))
  const closed = o.subjects.filter(s => {
    const earlier = was.get(s.id)
    return !isOpen(s) && s.closedAt === now && (earlier === undefined || isOpen(earlier))
  })
  const isClosedWorkNew = closed.some(s => !was.has(s.id))
  const isUnderWayWorkClosed = closed.some(s => {
    const earlier = was.get(s.id)
    return earlier !== undefined && isUnderWay(earlier)
  })

  const asked = new Set(Object.values(o.askSubjects).flat())
  const isWorkedOn = (s: Subject) => o.children.some(c => c.subjectId === s.id && isChildRunning(c, now))
  const isHeld = (s: Subject) => isOpen(s) && (asked.has(s.id) || isWorkedOn(s))
  const underWay = o.subjects.filter(s => isUnderWay(s) || isHeld(s))

  return {
    isEarlierWorkFinished: isUnderWayWorkClosed && !isClosedWorkNew,
    isWorkUnderWay: o.subjects.some(
      s => s.status === 'working' || (s.status === 'waits-on-other' && s.changedAt === now),
    ),
    isNothingUnderWay: underWay.length === 0,
    isChildWorking: o.subjects.some(s => isOpen(s) && isWorkedOn(s)),
    isOpenWorkClosed: closed.some(s => was.has(s.id)),
    isUnderWayWorkClosed,
    isClosedWorkNew,
    namesClosed: head => namesClosedWork(closed, head),
    namesFinished: description =>
      namesAny(
        o.subjects.filter(s => !isOpen(s)),
        description,
      ),
    namesUnderWay: text => namesAny(underWay, text),
  }
}

/**
 * Whether a head's description no longer says what the session is doing. It is stale once the head's work is done,
 * whatever else waits: the answer finished work that was under way before it, finished none that it started, and left
 * none working, newly waiting or worked on by a running child, and the head names none of the work still waiting or
 * held up. While other work goes on, a head that kept its title names work the answer finished, as
 * "Fixing the sync bug, then shipping 2.5" once the sync bug is done and 2.5 is under way. A side fix that opened and
 * closed in one answer after the description was written does not count then: "TestFlight notes" beside "Getting notes
 * 2.6 onto TestFlight" shares its words by chance, and the description still says what goes on. Once nothing is under way,
 * it is stale when it names any finished work, or when the answer finished the work it was about: under a kept title,
 * any work that was open before the answer, and under a new title, work that was under way before it or that it
 * started. A side fix that started and finished while the head's work waits queued leaves the description.
 */
function isDescriptionStale(head: StatusHead | null, isTitleKept: boolean, work: AnswerWork): boolean {
  if (head === null || head.description === '') return false
  const isHeadWorkDone =
    work.isEarlierWorkFinished &&
    !work.isWorkUnderWay &&
    !work.isChildWorking &&
    !work.namesUnderWay(`${head.title} ${head.description}`)
  if (isHeadWorkDone) return true
  if (!work.isNothingUnderWay) return isTitleKept && work.namesClosed(head)
  const isHeadWorkClosed = isTitleKept ? work.isOpenWorkClosed : work.isUnderWayWorkClosed || work.isClosedWorkNew

  return isHeadWorkClosed || work.namesFinished(head.description)
}

/**
 * The head after a HEAD line, read once the answer's subject changes have applied. While nothing is under way, a line
 * that keeps the title changes nothing when the head has no description or the answer closed work that was open before
 * it: then the call describes what comes after the work. A head with no description otherwise takes the line. A head
 * with a description holds when the answer finished work that was under way before it, started none it finished, and
 * left none under way, since the call reads queued work as the next focus. Otherwise a line that keeps the title keeps
 * the title's wording and takes the line's description, so a corrected description applies, and a line with another
 * title replaces the head.
 */
function headAfter(
  last: StatusHead | null,
  op: Extract<Op, { kind: 'head' }>,
  work: AnswerWork,
  now: number,
): StatusHead {
  const title = clipWords(op.title, NAME_KEPT)
  const description = clipWords(op.description, DESCRIPTION_KEPT)
  const line: StatusHead = description === '' ? { title, description } : { title, description, describedAt: now }
  if (last === null) return line
  const isIdleSameTitle = work.isNothingUnderWay && hasSameWords(last.title, op.title)
  if (isIdleSameTitle && (last.description === '' || work.isOpenWorkClosed)) return last
  if (last.description === '') return line
  const isQueuedWorkNext = work.isEarlierWorkFinished && !work.isWorkUnderWay
  if (isQueuedWorkNext) return last
  if (!hasSameWords(last.title, op.title)) return line
  const isSameDescription = line.description === '' || hasSameWords(last.description, line.description)

  return isSameDescription ? last : { ...line, title: last.title }
}

/** The head after a HEAD line in an answer that found the subjects `before`, read once its subject changes in `o` applied at `now`. */
export function headAfterLine(
  o: SessionStatus,
  op: Extract<Op, { kind: 'head' }>,
  before: readonly Subject[],
  now: number,
): StatusHead {
  return headAfter(o.head, op, answerWork(before, o, now), now)
}

/** `o` with the head's description cleared when it no longer says what the session is doing, as `isDescriptionStale` says. */
export function withStaleDescriptionCleared(o: SessionStatus, last: SessionStatus | null, now: number): SessionStatus {
  if (!o.head) return o
  const isTitleKept = !!last?.head && o.head.title === last.head.title
  const isStale = isDescriptionStale(o.head, isTitleKept, answerWork(last?.subjects ?? [], o, now))

  return isStale ? { ...o, head: { title: o.head.title, description: '' } } : o
}
