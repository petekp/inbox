import { createContext } from 'preact'
import { doneFoldRows, unfoldedRows } from '../../core/view/status-folds'
import type { MilestoneRow } from '../../core/view/status-goal-page'
import type { StatusRow } from '../../core/view/status-page'
import { closingFolds, entering, tabState } from './tab-state'
import { foldMotion } from './tab-fold-all'
import { isParentFolded } from './tab-status-fold'
import { stepLines } from './tab-line-steps'

/**
 * The rows of each done fold list that is drawn, with the rows still leaving in the places they had. A row's list is
 * keyed by the row's id, and a done milestone's by `milestoneFoldKey`, since a milestone that takes its fold shares the
 * fold's id with the "N done" row leaving under it.
 */
export type DrawnFolded = Record<string, StatusRow[]>

/** The drawn fold lists of the Status being drawn, which `StatusTab` provides from its drawn Status. */
export const FoldedRows = createContext<DrawnFolded>({})

type FoldRows = { key: string; id: string; rows: StatusRow[]; motion: (id: string) => string; isMilestone: boolean }

export const foldedRowMotion = (id: string) => `folded-${id}`
export const milestoneFoldKey = (fold: string) => `goal-${fold}`
export const milestoneFoldedMotion = (id: string) => `folded-goal-${id}`

const earlierPresses = (id: string) => tabState.ui.statusEarlier[id] ?? 0

/** The rows a done fold or counts line lists when open. */
export const rowFold = (r: StatusRow): FoldRows[] =>
  r.kind === 'done-fold' || r.kind === 'counts'
    ? [
        {
          key: r.id,
          id: r.id,
          rows: unfoldedRows(
            r.kind === 'done-fold' ? doneFoldRows(r, earlierPresses) : r.rows,
            () => false,
            isParentFolded,
          ),
          motion: foldedRowMotion,
          isMilestone: false,
        },
      ]
    : []

/** The rows a done milestone's fold lists when open. */
export const milestoneFold = (m: MilestoneRow): FoldRows[] =>
  m.foldId === null
    ? []
    : [
        {
          key: milestoneFoldKey(m.foldId),
          id: m.foldId,
          rows: doneFoldRows({ id: m.foldId, depth: 0, rows: m.rows }, earlierPresses),
          motion: milestoneFoldedMotion,
          isMilestone: true,
        },
      ]

const isListed = (fold: string) => tabState.ui.statusUnfolded.includes(fold) || closingFolds.has(foldMotion(fold))

/**
 * Steps the rows of each drawn done fold whose list is open or still shrinking, as `stepFolds` does for a Closed list.
 * A row grows in when it joins the list and leaves from its place when it goes, as when a finished subject folds its
 * children. A list the fold opens draws its rows at rest, since the list grows in as a whole. `folds` holds the folds
 * of every drawn line, the leaving ones too, so a list keeps its rows while its fold line leaves with them. A done
 * milestone that takes the fold of its open "N done" row draws its own list, which grows in as a new list while the
 * row's list leaves with the row.
 */
export function stepFolded(
  folds: FoldRows[],
  last: DrawnFolded | undefined,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
): DrawnFolded {
  const listed = folds.filter(f => isListed(f.id))
  const takesRowList = (f: FoldRows) => f.isMilestone && last?.[f.key] === undefined && last?.[f.id] !== undefined
  for (const f of listed.filter(takesRowList)) entering.add(`closed-${foldMotion(f.id)}`)

  return Object.fromEntries(listed.map(f => [f.key, stepLines(f.rows, last?.[f.key], f.motion, now, changed, kept)]))
}
