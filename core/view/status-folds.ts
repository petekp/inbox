import type { Ledger } from '../../types'
import { foldGlyph } from './fold-chevron'
import type { MilestoneRow } from './status-goal-page'
import { STALL_GAP } from './status-page-parts'
import type { StatusCount, StatusPage, StatusRow } from './status-page'

/**
 * Status parents and what waits on the person under each, by parent id. A parent is a subject with a delegate under it,
 * or a milestone of the goal that a subject serves, which the person can fold by its name. Under a subject, what waits
 * is each running delegate of it that Herdr shows blocked. Under a milestone, it is each open ask that holds up a subject
 * serving it, and each blocked delegate of such a subject. An ask that holds up the parent itself shows in the ask row
 * under it, which shows while the parent is folded, so it waits on no fold.
 */
export function waitingUnderParents(ledger: Pick<Ledger, 'overview' | 'items'>): Map<string, string[]> {
  const o = ledger.overview
  if (!o) return new Map()
  const blockedOf = (subjectId: string) =>
    o.children
      .filter(c => c.subjectId === subjectId && c.endedAt === null && c.delegateState === 'blocked')
      .map(c => c.id)
  const asksOf = (subjectId: string) =>
    ledger.items.filter(i => o.askSubjects[i.id]?.includes(subjectId)).map(i => i.id)
  const subjects = o.subjects.filter(x => x.into === null)
  const delegating = subjects.filter(x => o.children.some(c => c.subjectId === x.id))
  const milestones = o.goal ? o.milestones.filter(m => subjects.some(x => o.serves[x.id] === m.id)) : []

  return new Map<string, string[]>([
    ...delegating.map((x): [string, string[]] => [x.id, blockedOf(x.id)]),
    ...milestones.map((m): [string, string[]] => {
      const serving = subjects.filter(x => o.serves[x.id] === m.id)
      return [m.id, [...new Set(serving.flatMap(x => [...asksOf(x.id), ...blockedOf(x.id)]))]]
    }),
  ])
}

/** What the closed counts fold says before its counts. */
export const COUNTS_LABEL = 'Also open: '

/** The closed counts fold's line as one string, as "Also open: ● 3 working · ◌ 3 waiting", for a look that draws a fold as plain text. */
export const countsText = (counts: StatusCount[]) =>
  `${COUNTS_LABEL}${counts.map(c => `${c.mark} ${c.text}`).join(STALL_GAP)}`

/** `STALL_GAP` with a no-break space before its dot, so a wrapped line ends with the dot and never starts with it. */
export const COUNTS_GAP = STALL_GAP.replace(' ', '\u00a0')

/** A count's words after its mark, joined with no-break spaces so a wrapped line never splits a count. */
export const countWords = (c: StatusCount) => `\u00a0${c.text.replaceAll(' ', '\u00a0')}`

/** The closed counts fold's line as units that wrap whole: the label, then each count with its mark and, but for the last, the gap after it. A mark has its tone. */
export const countsUnits = (counts: StatusCount[]): { text: string; tone: StatusCount['tone'] | 'plain' }[][] => [
  [{ text: COUNTS_LABEL, tone: 'plain' }],
  ...counts.map((c, n) => [
    { text: c.mark, tone: c.tone },
    { text: `${countWords(c)}${n < counts.length - 1 ? COUNTS_GAP : ''}`, tone: 'plain' as const },
  ]),
]

/** The units `countsUnits` gives. */
export type CountsUnits = ReturnType<typeof countsUnits>

/** What follows a parent's name: v while its rows show, else › and how many rows of work its fold hides. */
export const parentChevron = (isCollapsed: boolean, foldCount: number) =>
  isCollapsed ? `${foldGlyph(false)} ${foldCount}` : foldGlyph(true)

/** Whether `id` names a parent the person folded, as a look reads its view's `collapsed`. */
export type IsCollapsed = (id: string) => boolean

const NONE_COLLAPSED: IsCollapsed = () => false

/** How many finished rows an open done fold lists at first, and how many more each Show earlier press adds. */
export const DONE_FOLD_PAGE = 30

/** The id of the Show earlier line at the end of the open done fold `foldId`. */
export const earlierId = (foldId: string) => `${foldId}-earlier`

/** How many times the person pressed Show earlier in each open done fold, by the fold's id. */
export type EarlierPresses = (foldId: string) => number

const NO_EARLIER: EarlierPresses = () => 0

/**
 * The rows an open done fold lists: its newest `DONE_FOLD_PAGE` rows, and `DONE_FOLD_PAGE` more for each Show earlier
 * press. While rows are left, an `earlier` row after them names how many the next press adds.
 */
export function doneFoldRows(
  fold: { id: string; depth: number; rows: StatusRow[] },
  presses: EarlierPresses = NO_EARLIER,
): StatusRow[] {
  const shown = DONE_FOLD_PAGE * (1 + presses(fold.id))
  const left = fold.rows.length - shown
  if (left <= 0) return fold.rows

  return [
    ...fold.rows.slice(0, shown),
    {
      kind: 'earlier',
      id: earlierId(fold.id),
      foldId: fold.id,
      depth: fold.depth + 1,
      text: `Show ${Math.min(left, DONE_FOLD_PAGE)} earlier`,
    },
  ]
}

/**
 * `rows` without the rows under each subject `isCollapsed` names, which sit deeper than it until the next row at its
 * depth. Its ask row stays, as the last row under it.
 */
function withoutCollapsed(rows: StatusRow[], isCollapsed: IsCollapsed): StatusRow[] {
  let hiddenBelow: number | null = null

  return rows.flatMap(r => {
    if (hiddenBelow !== null && r.depth > hiddenBelow)
      return r.kind === 'ask' && r.depth === hiddenBelow + 1 ? [{ ...r, branch: 'last' as const }] : []
    hiddenBelow = r.kind === 'subject' && isParentCollapsed(r, isCollapsed) ? r.depth : null
    return [r]
  })
}

/**
 * `rows` with each open done fold's rows one step in less, level with the fold's line, for a list too narrow for its
 * deepest rows to keep their text. The rows then join the milestone as the fold does: each gains an arm, and the fold's
 * arm turns from └─ to ├─ when rows follow it.
 */
export function withDoneFoldsLevel(rows: StatusRow[]): StatusRow[] {
  let foldAt: number | null = null

  return rows.map(r => {
    if (foldAt !== null && r.depth > foldAt) return { ...r, depth: r.depth - 1 }
    foldAt = r.kind === 'done-fold' ? r.depth : null
    return r
  })
}

/** A milestone's own ask rows, one step in from it, which show while the person folded it. */
const askRowsOf = (rows: StatusRow[]) => rows.filter(r => r.kind === 'ask' && r.depth === 1)

/**
 * Whether a subject's tree line runs down from its mark: an ask hangs under it, or rows of its children follow and the
 * person has not folded it.
 */
export const hasTreeDown = (r: StatusRow & { kind: 'subject' }, isCollapsed: IsCollapsed): boolean =>
  r.ask !== null || (r.hasChildren && !isParentCollapsed(r, isCollapsed))

/**
 * `rows` as a look draws them: each done fold and counts fold that `isUnfolded` names by id followed by the rows it
 * holds, which are finished work for a done fold, as `doneFoldRows` lists them, and open work for a counts fold, and
 * none of the rows under a subject `isCollapsed` names.
 */
export function unfoldedRows(
  rows: StatusRow[],
  isUnfolded: (id: string) => boolean,
  isCollapsed: IsCollapsed = NONE_COLLAPSED,
  presses: EarlierPresses = NO_EARLIER,
): StatusRow[] {
  return withoutCollapsed(rows, isCollapsed).flatMap(r =>
    !isUnfolded(r.id)
      ? [r]
      : r.kind === 'done-fold'
        ? [r, ...doneFoldRows(r, presses)]
        : r.kind === 'counts'
          ? [r, ...r.rows]
          : [r],
  )
}

/** Whether a subject's or milestone's rows are folded behind its name. */
export const isParentCollapsed = (p: { id: string; foldCount: number }, isCollapsed: IsCollapsed) =>
  p.foldCount > 0 && isCollapsed(p.id)

/**
 * The rows a look draws under a milestone: none while it is a done milestone folded to its name, and its finished
 * rows as a done fold lists them once the person unfolds it. Only its ask row while the person folded it, else its rows
 * with each unfolded done fold opened.
 */
export function milestoneRows(
  m: Pick<MilestoneRow, 'id' | 'foldId' | 'foldCount' | 'rows'>,
  isUnfolded: (id: string) => boolean,
  isCollapsed: IsCollapsed = NONE_COLLAPSED,
  presses: EarlierPresses = NO_EARLIER,
): StatusRow[] {
  if (m.foldId !== null)
    return isUnfolded(m.foldId) ? doneFoldRows({ id: m.foldId, depth: 0, rows: m.rows }, presses) : []

  return isParentCollapsed(m, isCollapsed) ? askRowsOf(m.rows) : unfoldedRows(m.rows, isUnfolded, isCollapsed, presses)
}

const listRows = (milestones: MilestoneRow[], rows: StatusRow[]) => [
  ...milestones.flatMap(m => [
    ...(m.subject ? [{ ...m.subject, foldCount: 0 }] : []),
    ...(m.foldId === null ? m.rows : []),
  ]),
  ...rows,
]

/**
 * Every row of the Status's list in the order the looks draw them: each milestone's rows, after the subject drawn in
 * its place, then the list after the goal. The milestone's fold holds that subject's rows, so the subject's own saved
 * fold hides none. A milestone folded to its name holds none. The rows of milestones behind a
 * met goal's shut fold are included, which `drawnStatusRows` leaves out. So are the rows of parents the person folded,
 * unless `isCollapsed` names them.
 */
export function statusListRows(page: StatusPage, isCollapsed: IsCollapsed = NONE_COLLAPSED): StatusRow[] {
  const milestones = (page.goal?.milestones ?? []).map(m =>
    isParentCollapsed(m, isCollapsed) ? { ...m, rows: askRowsOf(m.rows) } : m,
  )

  return withoutCollapsed(listRows(milestones, page.rows), isCollapsed)
}

/**
 * The rows of the Status's list a look draws while `isUnfolded` and `isCollapsed` say which folds are open, with each
 * done fold shut, as a look reports what it shows.
 */
export function drawnStatusRows(
  page: StatusPage,
  isUnfolded: (id: string) => boolean,
  isCollapsed: IsCollapsed = NONE_COLLAPSED,
): StatusRow[] {
  const fold = page.goal?.milestonesFold ?? null
  const milestones = fold !== null && !isUnfolded(fold.id) ? [] : (page.goal?.milestones ?? [])
  const shown = milestones.map(m => (isParentCollapsed(m, isCollapsed) ? { ...m, rows: askRowsOf(m.rows) } : m))

  return withoutCollapsed(listRows(shown, page.rows), isCollapsed)
}
