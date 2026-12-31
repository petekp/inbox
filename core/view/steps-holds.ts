import type { Child, Item, Milestone, SessionStatus, Subject } from '../../types'
import { isOpen } from '../domain/status-limits'
import { prsHolding } from '../domain/status-prs'
import { isHeldByAsk, stepOf } from '../domain/status-steps'
import { asksLinkedTo } from './status-goal-page'
import { linksOf, subjectLinksOf } from './status-links'
import type { LinkTargets, StatusLink } from './status-links'
import { withStatusOfWork } from './status-milestone-mark'
import { textBeyondName } from './status-page-parts'
import { byKey, servingWork } from './work-index'

type WorkSource = {
  o: SessionStatus
  items: readonly Item[]
  now: number
  targets: LinkTargets
  isTurnRunning: boolean
}

/** The Status with what its steps are drawn from, sorted once by the step and the work each part belongs to. */
export type Work = WorkSource & {
  /** The work that serves a step, finished work included. */
  servingOf: (m: Milestone) => readonly Subject[]
  childrenOf: (x: Subject) => readonly Child[]
  linksOf: (x: Subject) => readonly StatusLink[]
  /** The PRs in the way of a step: its own, those of its open work, then those its finished work left open, each once. */
  stepLinksOf: (m: Milestone) => readonly StatusLink[]
}

/** `linksOf` with each answer kept, for one page. */
function keptById<T extends { id: string }, L>(linksOf: (one: T) => L): (one: T) => L {
  const kept = new Map<string, L>()

  return one => {
    const links = kept.get(one.id) ?? linksOf(one)
    kept.set(one.id, links)
    return links
  }
}

export function workOf(source: WorkSource): Work {
  const { o, items, targets } = source
  const serving = byKey(o.subjects, x => (x.into === null ? o.serves[x.id] : null))
  const children = byKey(o.children, c => c.subjectId)
  const servingOf = (m: Milestone) => serving.get(m.id) ?? []
  const linksOfWork = keptById((x: Subject) =>
    subjectLinksOf(x, asksLinkedTo(items, o.askSubjects, x.id).length > 0, targets, prsHolding(o, x.id)),
  )
  const openPrs = { ...targets, endedPrs: [], findings: [] }
  const openPrsOf = (x: Subject) => {
    const holding = prsHolding(o, x.id)
    return holding.length === 0 ? [] : linksOf({ name: '', text: '' }, openPrs, holding)
  }
  const stepLinksOf = keptById((m: Milestone) => {
    const work = servingOf(m)
    const all = [
      ...linksOf(m, targets, prsHolding(o, m.id)),
      ...work.filter(isOpen).flatMap(linksOfWork),
      ...work.filter(x => x.status === 'done').flatMap(openPrsOf),
    ]
    const byTarget = new Map<string, StatusLink>()
    for (const link of all) if (!byTarget.has(link.to.id)) byTarget.set(link.to.id, link)
    return [...byTarget.values()]
  })

  return {
    ...source,
    servingOf,
    childrenOf: x => children.get(x.id) ?? [],
    linksOf: linksOfWork,
    stepLinksOf,
  }
}

/** The open work of a step that waits on someone else, where no ask or PR under the step says so. */
export function waitingWorkOf(m: Milestone, work: Work): Subject[] {
  const { o, items } = work
  const isPr = (link: StatusLink) => link.to.tab === 'prs'

  return work.servingOf(m).filter(x => {
    const isWaiting = isOpen(x) && x.status === 'waits-on-other'
    const isSaidByAsk = asksLinkedTo(items, o.askSubjects, x.id).length > 0
    return isWaiting && !isSaidByAsk && !work.linksOf(x).some(isPr)
  })
}

/** Whether an ask that held step `m` up closed since the last Status call. The next call drops its link. */
export const isAskJustClosed = (m: Milestone, { o, items }: Work): boolean =>
  isHeldByAsk(o, m, o.askSubjects, ask => !items.some(i => i.id === ask))

/** What the page calls step `m`: the work to do while its STEP line holds, else its outcome. */
export const stepName = (m: Milestone): string => stepOf(m)?.work ?? m.name

/** Whether work `x` has the name of its step, whose row then stands for both. */
export const isNamedLikeStep = (m: Milestone, x: Subject): boolean => textBeyondName(m.name, x.name) === null

/** Names the first step that waits on someone else. Null with none, or once a row under a step says what it waits on. */
export function holdText(openSteps: readonly Milestone[], work: Work): string | null {
  const serving = servingWork(work.o)
  for (const m of openSteps) {
    const hasPr = work.stepLinksOf(m).some(link => link.to.tab === 'prs')
    const isWaitNamed = waitingWorkOf(m, work).some(x => !isNamedLikeStep(m, x))
    if (hasPr || isWaitNamed) return null
    if (withStatusOfWork(m, work.o, serving).status === 'waits-on-other')
      return `“${stepName(m)}” waits on someone else.`
  }

  return null
}
