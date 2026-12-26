import type { Item, Milestone, SessionStatus, Subject } from '../../types'
import { isNamedAlike, isOpen, stems } from '../domain/status-limits'
import { statusListRows, type IsCollapsed } from './status-folds'
import { SUBJECT_MARKS, WAITS_ON_YOU_MARK } from './help'
import type { StatusTone } from './help'
import type { MilestoneRow } from './status-goal-page'
import type { StatusPage, StatusRow } from './status-page'

/** Whether `text` holds every key word of `name`, as `stems` gives them. */
function holdsEveryWordOf(text: string, name: string): boolean {
  const said = stems(text)
  const words = stems(name)

  return words.size > 0 && [...words].every(w => said.has(w))
}

/**
 * The page with the goal's Now line left out when it only repeats a working subject the goal draws as a row: every key
 * word of the line is in that subject's name or where it stands. A subject outside the goal, behind a fold, or under a
 * parent `isCollapsed` names does not count, so the goal still says what is under way.
 */
export function withoutRepeatedNow(page: StatusPage, o: SessionStatus | null, isCollapsed: IsCollapsed): StatusPage {
  const g = page.goal
  const nowText = o?.head ? o.head.description || o.head.title : null
  if (g === null || g.now === null || o === null || nowText === null) return page
  const goalRows = statusListRows({ ...page, rows: [] }, isCollapsed)
  const drawnIds = new Set(goalRows.flatMap(r => (r.kind === 'subject' ? [r.id] : [])))
  const isRepeated = o.subjects.some(
    x => drawnIds.has(x.id) && x.status === 'working' && holdsEveryWordOf(`${x.name} ${x.text}`, nowText),
  )

  return isRepeated ? { ...page, goal: { ...g, now: null } } : page
}

/**
 * The subject drawn in its milestone's place, or null. No open ask may link directly to the milestone, and a dropped
 * milestone has none. It is the one subject serving the milestone that is named alike and open while the milestone is
 * open, or done once the milestone is done, beside any other work that serves it.
 */
export function subjectInPlaceOf(o: SessionStatus, m: Milestone, items: readonly Item[]): Subject | null {
  if (m.status === 'dropped' || items.some(i => o.askSubjects[i.id]?.includes(m.id))) return null
  const isInStep = (x: Subject) => (isOpen(m) ? isOpen(x) : x.status === 'done')
  const alike = o.subjects.filter(
    x => x.into === null && o.serves[x.id] === m.id && isInStep(x) && isNamedAlike(m.name, x.name),
  )

  const [one, ...others] = alike

  return one && others.length === 0 ? one : null
}

/** The name a milestone and the subject drawn in its place share a row under: the one with more key words, and the milestone's on a tie. */
export const widerName = (milestoneName: string, subjectName: string): string =>
  stems(subjectName).size > stems(milestoneName).size ? subjectName : milestoneName

/**
 * Whether the head's title repeats a subject, while no goal is set, so its part draws no title: with at most one open
 * subject, the title is named alike with that subject, or holds every key word of a closed one `rows` draws. A title
 * broader than a finished part, such as the project's name, stays. Beside a second open subject the title stays.
 */
function isTitleRepeated(title: string, subjects: readonly Subject[], rows: readonly StatusRow[]): boolean {
  const drawnIds = new Set(rows.flatMap(r => (r.kind === 'subject' ? [r.id] : [])))
  const work = subjects.filter(x => x.into === null)
  if (work.filter(isOpen).length > 1) return false

  return work.some(x =>
    isOpen(x) ? isNamedAlike(title, x.name) : drawnIds.has(x.id) && holdsEveryWordOf(title, x.name),
  )
}

/**
 * The head's `part` row over `rows`, while the head is apart from the goal: while no goal is set, or once the goal is
 * met. With `rows` empty, a met goal's head is left out, and with no goal it draws while it has a description or the
 * session has work, so a page whose work is all finished and seen still says what the session is about.
 */
export function headPart(
  head: StatusPage['head'],
  goal: { isMet: boolean } | null,
  subjects: readonly Subject[],
  rows: readonly StatusRow[],
): StatusRow[] {
  if (head === null || (goal !== null && !goal.isMet)) return []
  const title = goal === null && isTitleRepeated(head.title, subjects, rows) ? null : head.title
  const isPageSubject = goal === null && (head.description !== null || subjects.length > 0)

  return (rows.length > 0 || isPageSubject) && (title ?? head.description) !== null
    ? [{ kind: 'part', id: 'head', depth: 0, text: title, description: head.description }]
    : []
}

const isHeldTone = (tone: StatusTone) => tone === 'needsYou' || tone === 'tasks'

/**
 * A milestone drawn as the subject in its place, from the rows `partRows` gives that subject at depth 0: the
 * subject's row takes the milestone's place on the path, and its ask row, links and children sit one step in, joined to the milestone's
 * column as loose work is. `rest` is the milestone's other work one step in, after them, and `restCount` the subjects
 * it holds, which its fold counts. The row keeps the milestone's own mark, which follows all its work. It takes the
 * subject's mark while the subject stands for a delegate that waits on the person. While no piece has started and no delegate works, it draws ○, since its text is the subject's, such as
 * "not started". `others` are the milestone's other subjects. A milestone an open ask holds keeps its tone, which counts
 * the asks on all its work. The row draws whichever of the two names has more key words, and the milestone's on a tie.
 */
export function milestoneAsSubject(
  m: MilestoneRow,
  subjectRows: StatusRow[],
  rest: StatusRow[] = [],
  restCount = 0,
  others: readonly Subject[] = [],
): MilestoneRow {
  const [row, ...under] = subjectRows
  if (row?.kind !== 'subject') return m
  const isDelegateBlocked = row.mark === WAITS_ON_YOU_MARK.mark
  const hasNoPieceStarted =
    row.mark === SUBJECT_MARKS.queued.mark && others.every(x => x.status === 'queued' || x.status === 'dropped')
  const isUnstarted = hasNoPieceStarted && m.mark !== SUBJECT_MARKS.working.mark
  const { mark, tone } = isDelegateBlocked || isUnstarted ? row : m
  const work = [...under.map(r => ('branch' in r ? { ...r, branch: null } : r)), ...rest]

  return {
    ...m,
    mark,
    tone: isHeldTone(m.tone) ? m.tone : tone,
    name: widerName(m.name, row.name),
    foldCount: work.length === 0 ? 0 : row.foldCount + restCount,
    text: row.text,
    was: row.was,
    rows: work,
    subject: row,
  }
}
