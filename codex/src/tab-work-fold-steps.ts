import { createContext } from 'preact'
import type { StatusRow } from '../../core/view/status-page'
import { closingFolds, tabState } from './tab-state'
import { foldMotion } from './tab-fold-all'
import { stepLines } from './tab-line-steps'
import { foldedRowMotion } from './tab-motion-keys'
import type { DrawnStatus, StatusListRow } from './tab-status-steps'

/** The rows of each fold whose list is drawn, by the fold's id, with the rows still leaving in the places they had. */
export type DrawnFolded = Record<string, StatusRow[]>

/** What a line reads of the Status being drawn, which `StatusTab` provides. */
export const DrawnRows = createContext<Pick<DrawnStatus, 'folded' | 'seen'>>({ folded: {}, seen: new Map() })

const isListed = (fold: string) => tabState.ui.statusUnfolded.includes(fold) || closingFolds.has(foldMotion(fold))

/**
 * Steps the rows of each fold in `rows` whose list is open or still shrinking. A row grows in when it joins the list
 * and leaves from its place when it goes. A list the fold opens draws its rows at rest, since the list grows in as a
 * whole. `rows` holds the leaving lines too, so a list keeps its rows while its fold's line leaves with them.
 */
export function stepFolded(
  rows: StatusListRow[],
  last: DrawnFolded | undefined,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
): DrawnFolded {
  return Object.fromEntries(
    rows.flatMap(r =>
      r.kind === 'work-fold' && isListed(r.id)
        ? [[r.id, stepLines(r.rows, last?.[r.id], foldedRowMotion(r.id), now, changed, kept)] as const]
        : [],
    ),
  )
}
