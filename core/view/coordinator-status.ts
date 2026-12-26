import type { Child } from '../../types'
import type { MilestoneRow } from './status-goal-page'
import { SUBJECT_MARKS } from './help'
import type { StatusPage, StatusRow } from './status-page'
import { carriedByChild, childRow, isSameName } from './status-page-parts'

type SubjectRow = StatusRow & { kind: 'subject' }

/**
 * The helpers a Status lists: the children, and the name of each one's session by the child's id. While a goal is open,
 * its page draws finished helpers apart from their work.
 */
type Helpers = { children: readonly Child[]; names: ReadonlyMap<string, string>; isGoalOpen: boolean }

/** The rows under one parent on its tree line, which ends at the last. A row in a milestone's column has no branch. */
const onTreeLine = (rows: readonly StatusRow[]): StatusRow[] =>
  rows.map((r, n) => {
    const hasBranch = (r.kind === 'child' || r.kind === 'ask' || r.kind === 'link') && r.branch !== null
    return hasBranch ? { ...r, branch: n === rows.length - 1 ? 'last' : 'mid' } : r
  })

/** Each child that runs or waits on its own row, by its session's name. "+ 2 more" then counts finished ones alone. */
const withLiveChildren = (rows: readonly StatusRow[], { names }: Helpers): StatusRow[] =>
  rows
    .flatMap((r): StatusRow[] => {
      if (r.kind !== 'more') return [r]
      const finished: StatusRow = { ...r, text: `+ ${r.finishedCount} more`, live: [] }
      const live = r.live.map(c => (r.branch === null ? { ...c, branch: null } : c))
      return [...live, ...(r.finishedCount > 0 ? [finished] : [])]
    })
    .map(r => (r.kind === 'child' ? { ...r, name: names.get(r.id) ?? r.name } : r))

/**
 * A subject, whose row reads `shownName`, with the rows under it. A helper has no row while its session is named like
 * the subject, which then stands for it, and gets one once the two names differ.
 */
function namedSubject(
  x: SubjectRow,
  shownName: string,
  under: readonly StatusRow[],
  helpers: Helpers,
  branch: 'last' | null,
): { row: SubjectRow; under: StatusRow[] } {
  const rows = withLiveChildren(under, helpers)
  const childOf = (id: string | null) => helpers.children.find(c => c.id === id)
  const carriedChild = childOf(x.standsFor)
  const carriedName = x.standsFor === null ? undefined : helpers.names.get(x.standsFor)
  const isDrawnApart =
    helpers.isGoalOpen && carriedChild?.delegateState === 'finished' && x.mark !== SUBJECT_MARKS.done.mark
  if (carriedChild && carriedName !== undefined && !isDrawnApart && !isSameName(carriedName, shownName)) {
    const own = childRow({ ...carriedChild, name: carriedName }, branch, x.depth + 1)
    return { row: { ...x, standsFor: null, hasChildren: true, foldCount: 1 }, under: onTreeLine([...rows, own]) }
  }

  const only = x.foldCount === 1 ? rows.find(r => r.kind === 'child') : undefined
  const onlyChild = only && helpers.names.has(only.id) ? childOf(only.id) : undefined
  const isDone = x.mark === SUBJECT_MARKS.done.mark
  if (only?.kind !== 'child' || !onlyChild || isDone || !isSameName(only.name, shownName))
    return { row: x, under: onTreeLine(rows) }

  const rest = rows.filter(r => r !== only)
  const carried = carriedByChild(onlyChild, x.ask !== null)
  const row = {
    ...x,
    ...carried,
    stall: carried ? null : x.stall,
    standsFor: only.id,
    hasChildren: rest.some(r => r.kind === 'link'),
    foldCount: 0,
  }

  return { row, under: onTreeLine(rest) }
}

function namedRows(rows: readonly StatusRow[], helpers: Helpers): StatusRow[] {
  const named: StatusRow[] = []
  for (let n = 0; n < rows.length;) {
    const row = rows[n]
    if (row === undefined) break
    const next = rows.findIndex((r, k) => k > n && r.depth <= row.depth)
    const end = row.kind !== 'subject' ? n + 1 : next === -1 ? rows.length : next
    if (row.kind === 'subject') {
      const subject = namedSubject(row, row.name, rows.slice(n + 1, end), helpers, 'last')
      named.push(subject.row, ...subject.under)
    } else if (row.kind === 'work-fold') named.push({ ...row, rows: namedRows(row.rows, helpers) })
    else named.push(...withLiveChildren([row], helpers))
    n = end
  }

  return named
}

function namedMilestone(m: MilestoneRow, helpers: Helpers): MilestoneRow {
  const x = m.subject
  if (!x) return { ...m, rows: namedRows(m.rows, helpers) }
  const ownIds = new Set(helpers.children.filter(c => c.subjectId === x.id).map(c => c.id))
  const isOwn = (r: StatusRow) => r.kind === 'ask' || r.kind === 'link' || r.kind === 'more' || ownIds.has(r.id)
  const restStart = m.rows.findIndex(r => !isOwn(r))
  const ownEnd = restStart === -1 ? m.rows.length : restStart
  const { row, under } = namedSubject(x, m.name, m.rows.slice(0, ownEnd), helpers, null)
  const rows = [...under, ...namedRows(m.rows.slice(ownEnd), helpers)]

  return { ...m, subject: row, rows, foldCount: rows.length === 0 ? 0 : m.foldCount - x.foldCount + row.foldCount }
}

/**
 * The Status of a coordinator's own page, which names every helper that runs or waits under its work. `names` holds
 * the name of each helper's session by the helper's id, so Status, Asks and the sessions list give a session one name.
 * A helper with no session keeps the name its agent gave it.
 */
export function withHelperNames(
  page: StatusPage,
  children: readonly Child[],
  names: ReadonlyMap<string, string>,
): StatusPage {
  const helpers = { children, names, isGoalOpen: page.goal !== null && !page.goal.isMet }
  const goal = page.goal && { ...page.goal, milestones: page.goal.milestones.map(m => namedMilestone(m, helpers)) }

  return { ...page, goal, rows: namedRows(page.rows, helpers) }
}
