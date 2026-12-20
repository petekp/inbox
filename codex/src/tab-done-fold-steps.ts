import { doneFoldRows, unfoldedRows } from '../../core/view/status-folds'
import type { MilestoneRow } from '../../core/view/status-goal-page'
import type { StatusRow } from '../../core/view/status-page'
import { closingFolds, tabState } from './tab-state'
import { foldMotion } from './tab-fold-all'
import { isParentFolded } from './tab-status-fold'
import { stepLines } from './tab-line-steps'

/** The rows of each done fold whose list is drawn, by fold id, with the rows still leaving in the places they had. */
export type DrawnFolded = Record<string, StatusRow[]>

type FoldRows = { id: string; rows: StatusRow[] }

export const foldedRowMotion = (id: string) => `folded-${id}`

export const earlierPresses = (id: string) => tabState.ui.statusEarlier[id] ?? 0

/** The rows a done fold or counts line lists when open. */
export const rowFold = (r: StatusRow): FoldRows[] =>
  r.kind === 'done-fold' || r.kind === 'counts'
    ? [
        {
          id: r.id,
          rows: unfoldedRows(r.kind === 'done-fold' ? doneFoldRows(r, earlierPresses) : r.rows, () => false, isParentFolded),
        },
      ]
    : []

/** The rows a done milestone's fold lists when open. */
export const milestoneFold = (m: MilestoneRow): FoldRows[] =>
  m.foldId === null ? [] : [{ id: m.foldId, rows: doneFoldRows({ id: m.foldId, depth: 0, rows: m.rows }, earlierPresses) }]

const isListed = (fold: string) =>
  tabState.ui.statusUnfolded.includes(fold) || closingFolds.has(foldMotion(fold))

/**
 * Steps the rows of each drawn done fold whose list is open or still shrinking, as `stepFolds` does for a Closed list.
 * A row grows in when it joins the list and leaves from its place when it goes, as when a finished subject folds its
 * children. A list the fold opens draws its rows at rest, since the list grows in as a whole. `folds` holds the folds
 * of every drawn line, the leaving ones too, so a list keeps its rows while its fold line leaves with them.
 */
export function stepFolded(
  folds: FoldRows[],
  last: DrawnFolded | undefined,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
): DrawnFolded {
  return Object.fromEntries(
    folds
      .filter(f => isListed(f.id))
      .map(f => [f.id, stepLines(f.rows, last?.[f.id], foldedRowMotion, now, changed, kept)]),
  )
}
