import { isOpen } from '../core/domain/status-limits'
import { IDLE_MARK, SUBJECT_MARKS, WAITS_ON_YOU_MARK } from '../core/view/help'
import type { StatusPage, StatusRow } from '../core/view/status-page'
import type { Child, Item, Milestone, SessionStatus, Subject } from '../types'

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
    return row.kind === 'counts' ? subjectRowsOf(row.rows, milestoneId) : []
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

/** The mark a milestone with no subject in its place draws: its open work's, else its own, and ◐ while nothing runs for it. */
function milestoneMark(m: Milestone, o: SessionStatus, items: readonly Item[], isTurnRunning: boolean): string {
  const serving = o.subjects.filter(s => s.into === null && o.serves[s.id] === m.id)
  const statuses = new Set(serving.filter(isOpen).map(s => s.status))
  const ofWork = statuses.has('working')
    ? 'working'
    : statuses.has('queued')
      ? null
      : statuses.has('waits-on-other')
        ? 'waits-on-other'
        : null
  const status = isOpen(m) ? (ofWork ?? m.status) : m.status
  if (status !== 'working') return SUBJECT_MARKS[status].mark
  const heldIds = new Set(items.flatMap(i => o.askSubjects[i.id] ?? []))
  const isWorkFree = statuses.has('working')
    ? serving.some(s => s.status === 'working' && !heldIds.has(s.id))
    : !heldIds.has(m.id) && !serving.some(s => heldIds.has(s.id))
  const isTurnOnIt = isTurnRunning && isWorkFree
  const isChildOnIt = o.children.some(
    c => c.endedAt === null && c.delegateState !== 'blocked' && serving.some(s => s.id === c.subjectId),
  )

  return isTurnOnIt || isChildOnIt ? SUBJECT_MARKS.working.mark : IDLE_MARK.mark
}

/** Compares the mark, name, text and milestone of every subject and milestone row, folded ones too, with the saved Status. */
export function rowFailures(
  o: SessionStatus,
  page: StatusPage,
  shownChildren: readonly Child[],
  items: readonly Item[],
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
    const s = o.subjects.find(x => x.id === row.id && x.into === null)
    if (!s) return [`row "${row.name}" stands for no saved subject`]
    const isTextInName = s.status === 'done' && row.name === s.text && row.text === null
    const serves = o.serves[s.id]
    const parentId = o.goal && serves !== undefined && shownIds.has(serves) ? serves : null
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
    const inPlace = row.subject
    const isOtherWorkOpen = o.subjects.some(
      s => s.id !== inPlace?.id && s.into === null && isOpen(s) && o.serves[s.id] === m.id,
    )
    const isDrawnAsSubject = inPlace !== null && (!isOtherWorkOpen || inPlace.mark === WAITS_ON_YOU_MARK.mark)
    const mark = isDrawnAsSubject ? inPlace.mark : milestoneMark(m, o, items, isTurnRunning)
    return [
      ...(inPlace || row.name === m.name ? [] : [`milestone "${m.name}" is drawn as "${row.name}"`]),
      ...(row.mark === mark ? [] : [`milestone "${m.name}" should draw ${mark} and draws ${row.mark}`]),
    ]
  })
  return [...subjectProblems, ...milestoneProblems]
}
