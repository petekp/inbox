import type { Child, Milestone, SessionStatus, Subject } from '../../types'
import { isChildRunning } from './status-children'
import { hasSameWords } from './status-limits'

const NOT_STARTED_TEXTS = ['not started', 'not started yet'] as const

const saysNotStarted = (text: string): boolean => NOT_STARTED_TEXTS.some(known => hasSameWords(text, known))

type Work = Pick<Subject | Milestone, 'id' | 'status' | 'text' | 'changedAt'>

/** `work`, saved as working, as queued: with its time in `before` when that held it queued with the same words. */
function queued<T extends Work>(work: T, before: readonly T[]): T {
  const was = before.find(x => x.id === work.id)
  const isAsBefore = was?.status === 'queued' && hasSameWords(was.text, work.text)

  return { ...work, status: 'queued', ...(isAsBefore ? { changedAt: was.changedAt } : {}) }
}

/**
 * The subjects and milestones with each one queued that is saved as working while where it stands says only that it has
 * not started, and no helper works on it: a child for which `isRunning` holds, linked to the subject or to one that
 * serves the milestone. A milestone with a subject that began, finished ones too, has started, whatever its text says.
 */
export function withQueuedWhereUnstarted(
  o: Pick<SessionStatus, 'subjects' | 'milestones' | 'children' | 'serves'>,
  before: Pick<SessionStatus, 'subjects' | 'milestones'> | null,
  isRunning: (c: Child) => boolean,
): Pick<SessionStatus, 'subjects' | 'milestones'> {
  const helped = new Set(o.children.filter(isRunning).map(c => c.subjectId))
  const isUnstarted = (x: Work) => x.status === 'working' && saysNotStarted(x.text)
  const subjects = o.subjects.map(s => (isUnstarted(s) && !helped.has(s.id) ? queued(s, before?.subjects ?? []) : s))
  const hasBegun = (s: Subject) => !['queued', 'dropped'].includes(s.status) || helped.has(s.id)
  const begun = new Set(subjects.filter(hasBegun).map(s => o.serves[s.id]))
  const milestones = o.milestones.map(m =>
    isUnstarted(m) && !begun.has(m.id) ? queued(m, before?.milestones ?? []) : m,
  )

  return { subjects, milestones }
}

/** `o` at `now`, after an answer applied over `last`, with its unstarted work queued as `withQueuedWhereUnstarted` says. */
export function withUnstartedQueued(o: SessionStatus, last: SessionStatus | null, now: number): SessionStatus {
  const work = withQueuedWhereUnstarted(o, last, c => isChildRunning(c, now))
  const isSameWork =
    work.subjects.every((s, i) => s === o.subjects[i]) && work.milestones.every((m, i) => m === o.milestones[i])

  return isSameWork ? o : { ...o, ...work }
}
