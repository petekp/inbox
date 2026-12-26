import type { Child, SessionStatus, Subject } from '../../types'
import type { Op } from './status'
import { isChildRunning, isEndedAfter } from './status-children'
import { findMilestone } from './status-goal-ops'
import { findSubject, isOpen, NL } from './status-limits'
import type { StatusCallInput } from './status-prompt'
import { openWorkLinkedTo, prsHolding } from './status-prs'
import type { EndedPr } from './status-prs'

/**
 * Whether `op` answers for `s` when applied to `last`: it sets, closes, drops or gives a was line for it, repeats its
 * name in a NEW line, or links a running child or an open ask to it, as `idleSubjects` counts them at `now`. A line names
 * the subject `applyOps` finds for it.
 */
export function isLineFor(
  op: Op,
  s: Subject,
  last: SessionStatus | null,
  askIds: ReadonlySet<string>,
  now: number,
): boolean {
  const names = (ref: string) => findSubject(last?.subjects ?? [], ref)?.id === s.id
  if (op.kind === 'set' || op.kind === 'done' || op.kind === 'drop' || op.kind === 'was') return names(op.ref)
  if (op.kind === 'new') return names(op.name)
  const isLinkable = (ref: string) =>
    askIds.has(ref) || (last?.children ?? []).some(c => c.id === ref && isChildRunning(c, now))
  if (op.kind === 'link') return isLinkable(op.ref) && names(op.subject)

  return false
}

/**
 * Open work the answer has no line for, though PRs linked to it merged or closed, or its last delegates ended.
 * `hasOpenPr` says whether another PR linked to it is still open.
 */
export type FinishedFor = {
  id: string
  name: string
  prs: readonly EndedPr[]
  delegates: readonly Child[]
  hasOpenPr: boolean
}

const endedPrsOf = ({ last, endedPrs = [] }: StatusCallInput, id: string): EndedPr[] =>
  endedPrs.filter(pr => openWorkLinkedTo(last, pr.ref).includes(id))

/**
 * Whether `op` is a line for the subject or milestone `id`. A LINK line says nothing about a PR that ended, so it is
 * none for work such a PR is linked to.
 */
export function isFinishedForLine(op: Op, id: string, input: StatusCallInput): boolean {
  const { last, asks, now } = input
  if (op.kind === 'link' && endedPrsOf(input, id).length > 0) return false
  const subject = last?.subjects.find(s => s.id === id)
  if (subject) return isLineFor(op, subject, last, new Set(asks.map(a => a.id)), now)
  if (last === null) return false
  if (op.kind === 'milestone') return findMilestone(last, op.name)?.id === id
  const isWorkLine = op.kind === 'set' || op.kind === 'done' || op.kind === 'drop' || op.kind === 'was'

  return isWorkLine && findSubject(last.subjects, op.ref) === null && findMilestone(last, op.ref)?.id === id
}

/**
 * The delegates of the working subject `id` that ended since the last call read the Status, when nothing runs for it any
 * more and no open ask holds it up. Empty otherwise. One that ended with no `finished` state is one a wait returned for,
 * or one Herdr no longer lists.
 */
function lastDelegatesOf({ last, asks, now }: StatusCallInput, id: string): Child[] {
  const isWorking = last?.subjects.some(s => s.id === id && s.status === 'working') ?? false
  const isHeld = asks.some(a => last?.askSubjects[a.id]?.includes(id))
  const children = (last?.children ?? []).filter(c => c.subjectId === id)
  const isWorkRunning = children.some(c => isChildRunning(c, now))

  return isWorking && !isHeld && !isWorkRunning
    ? children.filter(c => c.kind === 'delegate' && isEndedAfter(c, last?.lastCallReadAt ?? null))
    : []
}

/**
 * The work still open in `after`, the Status with the answer applied, that a PR in `endedPrs` is linked to, or whose last
 * running delegate ended, and that no line of the answer names. A milestone with open work under it is left out, since
 * that work says what is left.
 */
export function finishedForWithNoLine(
  input: StatusCallInput,
  after: SessionStatus | null,
  ops: readonly Op[],
): FinishedFor[] {
  if (after === null) return []
  const openPrs = new Set(input.prs?.map(pr => pr.ref))
  const isUnderOpenWork = (id: string) => after.subjects.some(s => isOpen(s) && after.serves[s.id] === id)
  const stillOpen = [
    ...after.subjects.filter(isOpen),
    ...after.milestones.filter(m => isOpen(m) && !isUnderOpenWork(m.id)),
  ].filter(x => !ops.some(op => isFinishedForLine(op, x.id, input)))

  return stillOpen.flatMap(({ id, name }): FinishedFor[] => {
    const prs = endedPrsOf(input, id)
    const delegates = lastDelegatesOf(input, id)
    const hasOpenPr = prsHolding(input.last, id).some(ref => openPrs.has(ref))

    return prs.length + delegates.length === 0 ? [] : [{ id, name, prs, delegates, hasOpenPr }]
  })
}

/** What ended for the work, in words. */
function endedText({ prs, delegates }: FinishedFor): string {
  const ended = (c: Child) => (c.delegateState === 'finished' ? 'finished' : 'stopped running')

  return [
    ...prs.map(pr => `${pr.ref} ${pr.how === 'merged' ? 'merged' : 'closed without merging'}`),
    ...delegates.map(c => `${c.id} ${c.name} ${ended(c)} and nothing else runs for it`),
  ].join(' and ')
}

const DROP_LINE = 'DROP with why when it was left behind'

/**
 * The lines the second ask offers for the work. It offers DONE first only for a merge with no linked PR still open. A
 * PR that closed without merging finished nothing, and a delegate often stops before its work is checked or merged.
 */
function linesOffered({ prs, hasOpenPr }: FinishedFor): string {
  const hasMerged = prs.some(pr => pr.how === 'merged')
  if (hasOpenPr || (prs.length > 0 && !hasMerged)) return `SET with where the work goes now, or ${DROP_LINE}`
  if (hasMerged)
    return `DONE when that was the last of its work, SET with what is left when more of it is still to come, such as another PR, or ${DROP_LINE}`

  return `SET with what is left, such as a check or a merge, DONE only when none of its work is left, or ${DROP_LINE}`
}

export const finishedForAsk = (work: readonly FinishedFor[]): string =>
  [
    'Your answer has no line for this open work, though something ended for it. Write one line for each:',
    ...work.map(w => `- ${w.id} ${w.name}, since ${endedText(w)}: ${linesOffered(w)}.`),
  ].join(NL)

/**
 * What a call read when no question got a readable answer about the work in `unanswered`: the refs of the ended PRs, and
 * the time up to which it read the delegates that ended. The next call reads the rest again.
 */
export function endsRead(
  { endedPrs = [], now }: StatusCallInput,
  unanswered: readonly FinishedFor[],
): { endedPrs: string[]; upTo: number } {
  const unreadPrs = new Set(unanswered.flatMap(w => w.prs.map(pr => pr.ref)))
  const unreadEnds = unanswered.flatMap(w => w.delegates.flatMap(c => c.endedAt ?? []))

  return {
    endedPrs: endedPrs.map(pr => pr.ref).filter(ref => !unreadPrs.has(ref)),
    upTo: unreadEnds.length === 0 ? now : Math.min(...unreadEnds) - 1,
  }
}
