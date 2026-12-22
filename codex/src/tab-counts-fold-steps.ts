import { createContext } from 'preact'
import { unfoldedRows } from '../../core/view/status-folds'
import type { StatusRow } from '../../core/view/status-page'
import { closingFolds, tabState } from './tab-state'
import { foldMotion } from './tab-fold-all'
import { isParentFolded } from './tab-status-fold'
import { stepLines } from './tab-line-steps'

/** The rows of each counts fold whose list is drawn, by the fold's id, with the rows still leaving in the places they had. */
type DrawnFolded = Record<string, StatusRow[]>

/** The drawn fold lists of the Status being drawn, which `StatusTab` provides from its drawn Status. */
export const FoldedRows = createContext<DrawnFolded>({})

export const foldedRowMotion = (id: string) => `folded-${id}`

const isListed = (fold: string) => tabState.ui.statusUnfolded.includes(fold) || closingFolds.has(foldMotion(fold))

/**
 * Steps the rows under each counts line in `rows` whose list is open or still shrinking, as `stepFolds` does for a
 * Closed list. A row grows in when it joins the list and leaves from its place when it goes. A list the fold opens draws
 * its rows at rest, since the list grows in as a whole. `rows` holds the leaving lines too, so a list keeps its rows
 * while its counts line leaves with them.
 */
export function stepFolded(
  rows: StatusRow[],
  last: DrawnFolded | undefined,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
): DrawnFolded {
  return Object.fromEntries(
    rows.flatMap(r => {
      if (r.kind !== 'counts' || !isListed(r.id)) return []
      const listed = unfoldedRows(r.rows, () => false, isParentFolded)

      return [[r.id, stepLines(listed, last?.[r.id], foldedRowMotion, now, changed, kept)] as const]
    }),
  )
}
