import type { Item, Milestone, SessionStatus, Subject } from '../../types'
import { isOpen } from '../domain/status-limits'
import { prsHolding } from '../domain/status-prs'
import { stepOf } from '../domain/status-steps'
import { asksLinkedTo } from './status-goal-page'
import { linksOf, subjectLinksOf } from './status-links'
import type { LinkTargets, StatusLink } from './status-links'
import { withStatusOfWork } from './status-milestone-mark'
import { textBeyondName } from './status-page-parts'

/** The Status with what its steps are drawn from. */
export type Work = {
  o: SessionStatus
  items: readonly Item[]
  now: number
  targets: LinkTargets
  isTurnRunning: boolean
}

export const servingOf = (o: SessionStatus, m: Milestone): Subject[] =>
  o.subjects.filter(x => x.into === null && o.serves[x.id] === m.id)

export const linksOfWork = (x: Subject, { o, items, targets }: Work): StatusLink[] =>
  subjectLinksOf(x, asksLinkedTo(items, o.askSubjects, x.id).length > 0, targets, prsHolding(o, x.id))

/** The PRs still open that finished work `x` waits on. */
const openPrsOf = (x: Subject, { o, targets }: Work): StatusLink[] =>
  linksOf({ name: '', text: '' }, { ...targets, endedPrs: [] }, prsHolding(o, x.id))

/** The PRs in the way of a step: its own, those of its open work, then those its finished work left open, each once. */
export function stepLinks(m: Milestone, work: Work): StatusLink[] {
  const { o, targets } = work
  const serving = servingOf(o, m)
  const all = [
    ...linksOf(m, targets, prsHolding(o, m.id)),
    ...serving.filter(isOpen).flatMap(x => linksOfWork(x, work)),
    ...serving.filter(x => x.status === 'done').flatMap(x => openPrsOf(x, work)),
  ]

  return all.filter((link, n) => all.findIndex(other => other.to.id === link.to.id) === n)
}

/** The open work of a step that waits on someone else, where no ask or PR under the step says so. */
export function waitingWorkOf(m: Milestone, work: Work): Subject[] {
  const { o, items } = work
  const isPr = (link: StatusLink) => link.to.tab === 'prs'

  return servingOf(o, m).filter(x => {
    const isWaiting = isOpen(x) && x.status === 'waits-on-other'
    const isSaidByAsk = asksLinkedTo(items, o.askSubjects, x.id).length > 0
    return isWaiting && !isSaidByAsk && !linksOfWork(x, work).some(isPr)
  })
}

/** Whether an ask that held step `m` up closed since the last Status call. The next call drops its link. */
export const isAskJustClosed = (m: Milestone, { o, items }: Work): boolean =>
  Object.entries(o.askSubjects).some(([ask, held]) => {
    const isOpenAsk = items.some(i => i.id === ask)
    return !isOpenAsk && held.some(id => id === m.id || o.serves[id] === m.id)
  })

/** What the page calls step `m`: the work to do while its STEP line holds, else its outcome. */
export const stepName = (m: Milestone): string => stepOf(m)?.work ?? m.name

/** Whether work `x` has the name of its step, whose row then stands for both. */
export const isNamedLikeStep = (m: Milestone, x: Subject): boolean => textBeyondName(m.name, x.name) === null

/** Names the first step that waits on someone else. Null with none, or once a row under a step says what it waits on. */
export function holdText(openSteps: readonly Milestone[], work: Work): string | null {
  for (const m of openSteps) {
    const hasPr = stepLinks(m, work).some(link => link.to.tab === 'prs')
    const isWaitNamed = waitingWorkOf(m, work).some(x => !isNamedLikeStep(m, x))
    if (hasPr || isWaitNamed) return null
    if (withStatusOfWork(m, work.o).status === 'waits-on-other') return `“${stepName(m)}” waits on someone else.`
  }

  return null
}
