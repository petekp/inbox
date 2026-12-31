import type { Child, Item, Milestone, Subject } from '../../types'
import { prNoun } from '../domain/forge'
import { capitalized } from '../domain/press-labels'
import { isChildRunning } from '../domain/status-children'
import { isOpen, OPEN_SUBJECTS } from '../domain/status-limits'
import { SUBJECT_MARKS } from './help'
import type { PrLine } from './pr-line'
import { findingLinks, linkRowId, prLinesOf } from './status-links'
import type { LinkTargets } from './status-links'
import type { StatusRow } from './status-page'
import { childRow, isChildWorking, partRows } from './status-page-parts'
import type { ListContext } from './status-page-parts'
import { textBesidePrs } from './step-text'
import type { Work } from './steps-holds'
import type { StepsTeam } from './steps-team'

export const STEP_FOLD_IDS = { done: 'steps-done', running: 'also-running', open: 'more-open' } as const
type StepFoldId = (typeof STEP_FOLD_IDS)[keyof typeof STEP_FOLD_IDS]

/** Rows behind one line, which the person opens in place. */
export type StepsFold = { id: StepFoldId; text: string; rows: StatusRow[] }

/** A label over rows. A null text draws the rule alone. */
export type StepsPart = { text: string | null; rows: StatusRow[]; folds: StepsFold[] }

/**
 * The open PRs that no step or work on the page has, on one line: what they are, then each one's number. A key presses
 * only what the page draws, so these PRs carry no state or button.
 */
export type OtherPrs = { text: string; prs: PrLine[] }

const OTHER_PRS_ID = 'other-prs'

/** The open PRs in `targets` that are not among `shown`, those the rest of the page draws. */
export function otherPrs({ prs }: LinkTargets, shown: readonly PrLine[]): OtherPrs | null {
  const shownRefs = new Set(shown.map(pr => pr.ref))
  const rest = prs.filter(pr => !shownRefs.has(pr.ref))
  const [first] = rest
  if (first === undefined) return null
  const nouns = new Set(rest.map(pr => prNoun(pr.ref)))
  const noun = nouns.size === 1 ? prNoun(first.ref) : 'PR'
  const isOne = rest.length === 1
  const named = isOne ? noun : `${noun}s`
  const text = shown.length === 0 ? named : `${isOne ? 'another' : 'other'} ${named}`

  return {
    text: capitalized(text),
    prs: rest.map(pr => ({ id: linkRowId(OTHER_PRS_ID, pr.id), ...pr.line, state: null, key: null })),
  }
}

const sessionRow = ({ id, name }: StepsTeam['running'][number]): StatusRow => ({
  kind: 'child',
  id,
  depth: 0,
  ...SUBJECT_MARKS.working,
  isRunning: true,
  name,
  text: null,
  branch: null,
})

/** The open work that serves no open step, as running rows and the rest. `sessions` run apart from this one's Status. */
export function otherWork(
  work: Work,
  openSteps: Milestone[],
  listedAsks: Item[],
  isGoalOpen: boolean,
  sessions: StepsTeam['running'],
): StepsPart | null {
  const { o, items, now, isTurnRunning } = work
  const stepIds = new Set(openSteps.map(m => m.id))
  const servesStep = (x: Subject) => stepIds.has(o.serves[x.id] ?? '')
  const open = o.subjects
    .filter(x => x.into === null && isOpen(x) && !servesStep(x))
    .sort((x, y) => y.changedAt - x.changedAt)
  const isLive = (c: Child) => isChildRunning(c, now) && c.delegateState !== 'finished'
  const hasWorkingChild = (x: Subject) => work.childrenOf(x).some(c => isChildWorking(c) && isLive(c))
  const isRunning = (x: Subject) => x.status === 'working' || hasWorkingChild(x)
  const ctx: ListContext = {
    isNew: () => false,
    isHeld: () => false,
    holdKindsOf: () => [],
    askSettingMarkOf: () => null,
    items,
    linksOf: x => findingLinks(work.linksOf(x)),
    milestoneLinksOf: () => [],
    running: [],
    isFinishedApart: true,
    isTurnRunning,
    now,
  }
  const openById = new Map(open.map(x => [x.id, x]))
  const rowsOf = (subjects: Subject[]) =>
    partRows(subjects, ctx, 0).map(r => {
      const x = r.kind === 'subject' ? openById.get(r.id) : undefined
      if (r.kind !== 'subject' || x === undefined) return r
      const prs = prLinesOf(r.id, work.linksOf(x))

      return {
        ...r,
        isRunning: r.isRunning || hasWorkingChild(x),
        text: textBesidePrs(r.text, prs),
        prs,
      }
    })
  const holderOf = (c: Child) => o.subjects.find(x => x.id === c.subjectId)
  const loose = o.children.filter(c => {
    if (!isChildWorking(c) || !isLive(c)) return false
    const holder = holderOf(c)
    return holder === undefined || (!isOpen(holder) && !servesStep(holder))
  })
  const running = open.filter(isRunning)
  const isShownByAsk = (x: Subject) => listedAsks.some(i => (o.askSubjects[i.id] ?? []).includes(x.id))
  const rest = open.filter(x => !isRunning(x) && !isShownByAsk(x))
  const restFold = (more: Subject[]): StepsFold[] =>
    more.length === 0 ? [] : [{ id: STEP_FOLD_IDS.open, text: `${more.length} more open`, rows: rowsOf(more) }]
  const looseRows: StatusRow[] = [...loose.map(c => childRow(c, null, 0)), ...sessions.map(sessionRow)]
  const runningCount = running.length + looseRows.length
  if (runningCount + rest.length === 0) return null
  if (!isGoalOpen) {
    const shown = running.slice(0, OPEN_SUBJECTS)
    const rows = [...rowsOf(shown), ...looseRows]

    return {
      text: rows.length > 0 ? 'Under way' : null,
      rows,
      folds: restFold([...running.slice(OPEN_SUBJECTS), ...rest]),
    }
  }
  const runningFold: StepsFold[] =
    runningCount === 0
      ? []
      : [
          {
            id: STEP_FOLD_IDS.running,
            text: `Also under way: ${runningCount}`,
            rows: [...rowsOf(running), ...looseRows],
          },
        ]

  return { text: null, rows: [], folds: [...runningFold, ...restFold(rest)] }
}
