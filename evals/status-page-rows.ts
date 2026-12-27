import { isOpen, isUnderWay } from '../core/domain/status-limits'
import { IDLE_MARK, SUBJECT_MARKS, WAITS_ON_YOU_MARK } from '../core/view/help'
import type { MilestoneRow } from '../core/view/status-goal-page'
import type { StatusPage, StatusRow } from '../core/view/status-page'
import type { Child, Milestone, SessionStatus, Subject } from '../types'

const comparableName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[\s\-_]+/g, '')
    .replace(/[.!?:;,…]+$/, '')

/** The one shown child of an open subject that has the subject's name, whose state the subject's own row draws. */
export function loneChildOf(s: Subject, shownChildren: readonly Child[]): Child | null {
  const [child, ...rest] = shownChildren.filter(c => c.subjectId === s.id)
  const isAlike = child !== undefined && comparableName(child.name) === comparableName(s.name)
  return isOpen(s) && isAlike && rest.length === 0 ? child : null
}

type Place = { row: StatusRow & { kind: 'subject' }; milestoneId: string | null }

function subjectRowsOf(rows: readonly StatusRow[], milestoneId: string | null): Place[] {
  return rows.flatMap(row => {
    if (row.kind === 'subject') return [{ row, milestoneId }]
    return row.kind === 'work-fold' ? subjectRowsOf(row.rows, milestoneId) : []
  })
}

function marksFor(s: Subject, lone: Child | null): string[] {
  const own = SUBJECT_MARKS[s.status].mark
  return [
    own,
    ...(s.status === 'working' ? [IDLE_MARK.mark] : []),
    ...(lone?.delegateState === 'blocked' ? [WAITS_ON_YOU_MARK.mark] : []),
    ...(lone?.delegateState === 'finished' ? [SUBJECT_MARKS.done.mark] : []),
    ...(lone && lone.endedAt === null ? [SUBJECT_MARKS.working.mark] : []),
  ]
}

/**
 * Why the mark `row` draws for the open milestone `m` cannot be true, judged from what the page draws under it, or null. It rules
 * out marks one at a time and never works out the right one, so it does not repeat the page's own rule.
 */
function untrueMark(row: MilestoneRow, m: Milestone, o: SessionStatus, isTurnRunning: boolean): string | null {
  const serving = o.subjects.filter(s => s.into === null && o.serves[s.id] === m.id)
  const open = serving.filter(isOpen)
  const inPlace = row.subject
  const isDelegateBlocked = inPlace?.mark === WAITS_ON_YOU_MARK.mark
  const isDelegateFinished = inPlace?.mark === SUBJECT_MARKS.done.mark && open.every(s => s.id === inPlace.id)
  if (isDelegateBlocked || isDelegateFinished)
    return row.mark === inPlace.mark ? null : `the delegate in its line draws ${inPlace.mark}`
  const isChildAtWork = o.children.some(
    c => c.endedAt === null && c.delegateState !== 'blocked' && serving.some(s => s.id === c.subjectId),
  )
  const isRowRunning = [inPlace, ...row.rows].some(r => r !== null && 'isRunning' in r && r.isRunning)
  if (isChildAtWork || isRowRunning) return row.mark === SUBJECT_MARKS.working.mark ? null : 'work runs under it'
  const isAnyWorking = open.some(s => s.status === 'working')
  const saysNotStarted = inPlace !== null && serving.every(s => s.status === 'queued' || s.status === 'dropped')
  const ruledOut = [
    { mark: SUBJECT_MARKS.working.mark, isWrong: !isTurnRunning, why: 'nothing runs' },
    {
      mark: SUBJECT_MARKS.working.mark,
      isWrong: open.length > 0 && !isAnyWorking,
      why: 'no row under it is worked on',
    },
    { mark: SUBJECT_MARKS.queued.mark, isWrong: open.some(isUnderWay), why: 'work under it has started' },
    { mark: SUBJECT_MARKS['waits-on-other'].mark, isWrong: isAnyWorking, why: 'a row under it is worked on' },
    ...[IDLE_MARK, SUBJECT_MARKS['waits-on-other']].map(({ mark }) => ({
      mark,
      isWrong: saysNotStarted,
      why: 'its line stands for work that has not started',
    })),
    { mark: SUBJECT_MARKS.done.mark, isWrong: true, why: 'it is open' },
    { mark: SUBJECT_MARKS.dropped.mark, isWrong: true, why: 'it is open' },
  ]

  return ruledOut.find(r => r.mark === row.mark && r.isWrong)?.why ?? null
}

/** Compares the mark, name, text and milestone of every subject and milestone row, folded ones too, with the saved Status. */
export function rowFailures(
  o: SessionStatus,
  page: StatusPage,
  shownChildren: readonly Child[],
  isTurnRunning: boolean,
): string[] {
  const milestones = page.goal?.milestones ?? []
  const shownIds = new Set(milestones.map(m => m.id))
  const places = [
    ...milestones.flatMap(m => [
      ...(m.subject ? [{ row: m.subject, milestoneId: m.id }] : []),
      ...subjectRowsOf(m.rows, m.id),
    ]),
    ...subjectRowsOf(page.rows, null),
  ]
  const subjectProblems = places.flatMap(({ row, milestoneId }) => {
    const finished = o.milestones.find(m => m.id === row.id && !isOpen(m))
    if (finished) {
      const mark = SUBJECT_MARKS[finished.status].mark
      const sharing = o.subjects.find(x => x.id === row.standsFor)
      const isNamed = row.name === finished.name || row.name === sharing?.name
      return [
        ...(isNamed ? [] : [`milestone "${finished.name}" is drawn as "${row.name}"`]),
        ...(row.mark === mark ? [] : [`milestone "${finished.name}" is ${finished.status} and draws ${row.mark}`]),
      ]
    }
    const s = o.subjects.find(x => x.id === row.id && x.into === null)
    if (!s) return [`row "${row.name}" stands for no saved subject`]
    const isTextInName = s.status === 'done' && row.name === s.text && row.text === null
    const serves = o.serves[s.id]
    const isUnderMilestone = o.goal !== null && isOpen(s) && serves !== undefined && shownIds.has(serves)
    const parentId = isUnderMilestone ? serves : null
    const marks = marksFor(s, loneChildOf(s, shownChildren))
    return [
      ...(row.name !== s.name && !isTextInName ? [`"${s.name}" is drawn as "${row.name}"`] : []),
      ...(row.text !== null && row.text !== s.text ? [`"${s.name}" reads "${row.text}", saved "${s.text}"`] : []),
      ...(marks.includes(row.mark) ? [] : [`"${s.name}" is ${s.status} and draws ${row.mark}`]),
      ...(milestoneId === parentId
        ? []
        : [`"${s.name}" is drawn under ${milestoneId ?? 'no milestone'}, and serves ${parentId ?? 'none shown'}`]),
    ]
  })
  const milestoneProblems = milestones.flatMap(row => {
    const m = o.milestones.find(x => x.id === row.id)
    if (!m) return []
    const why = untrueMark(row, m, o, isTurnRunning)
    return [
      ...(row.subject || row.name === m.name ? [] : [`milestone "${m.name}" is drawn as "${row.name}"`]),
      ...(why === null ? [] : [`milestone "${m.name}" draws ${row.mark}, and ${why}`]),
    ]
  })
  return [...subjectProblems, ...milestoneProblems]
}
