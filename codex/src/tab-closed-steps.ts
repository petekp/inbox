import { closedShown, NEEDS_YOU_GROUPS } from '../../core/view/rows'
import { closedLineView } from '../../core/view/closed-line'
import type { ClosedLineView } from '../../core/view/closed-line'
import { drawnPrIds } from '../../core/view/pr-closed'
import { entryId, settledIn } from '../../core/view/action-plan'
import { FINDING_GROUPS } from '../../core/view/help'
import type { ShownTab } from '../../core/view/tabs'
import type { Finding, FoldKind } from '../../types'
import type { TabView as View } from './core'
import { closingFolds, drawnRows, tabState } from './tab-state'
import type { Entry, Lists } from './tab-state'
import type { DrawnPrs } from './tab-pr-steps'
import { stepLines } from './tab-line-steps'

/**
 * A group's Closed fold as the tab draws it: its count, and the lines of its Closed list while the fold is open, the
 * lines still leaving among them, or null while the list is not drawn. The count takes in the lines that leave the
 * fold, as on Reopen, so it drops once a line has left, never while the line still shows under it. A line that leaves
 * the list only because newer lines pushed it past `CLOSED_SHOWN` is still in the fold, and counts once.
 */
export type DrawnFold = { total: number; lines: ClosedLineView[] | null }

/** The Closed folds of the tab the last draw drew, by kind. */
export type DrawnFolds = Partial<Record<FoldKind, DrawnFold>>

export const NO_FOLD: DrawnFold = { total: 0, lines: null }

export const closedLineMotion = (lineId: string) => `fold-line-${lineId}`

/** The entries that stay in their list: every entry but the rows that leave. */
export const staying = (entries: Entry[]): Entry[] =>
  entries.filter(x => drawnRows.get(entryId(x))?.track.state !== 'leaving')

/** The settled rows that stay in place. A row that leaves is in its Closed fold from the draw its leave starts. */
export const settledInPlace = (entries: Entry[]): Set<string> => settledIn(staying(entries))

type ClosedEntry = Parameters<typeof closedLineView>[0]

/**
 * Steps the lines of each open Closed list on the tab `tab` through the row states, as `stepLists` does for rows. A
 * line grows in when it joins the list, as when a settled row leaves into its fold, and leaves from its place when it
 * goes, as when Reopen or Undo brings its row back. A list the fold opens draws its lines at rest, since the list grows
 * in as a whole. Runs after the rows are stepped, since a row that leaves counts in its fold from the start of its exit.
 */
export function stepFolds(
  v: View,
  tab: ShownTab,
  lists: Lists,
  prs: DrawnPrs | null,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
): DrawnFolds {
  const folds: DrawnFolds = {}
  const stepFold = (kind: FoldKind, closed: ClosedEntry[], drawn: ReadonlySet<string>) => {
    const shown = closedShown(closed, drawn, tabState.ui.closedAll.includes(kind)).map(d => closedLineView(d))
    const isListed = tabState.ui.unfolded.includes(kind) || closingFolds.has(kind)
    const last = tabState.lastFolds?.[kind]?.lines ?? undefined
    const lines = isListed ? stepLines(shown, last, closedLineMotion, now, changed, kept) : null
    const inFold = new Set(closed.filter(d => !drawn.has(d.id)).map(d => d.id))
    const leftFold = (lines ?? []).filter(
      d => !inFold.has(d.id) && drawnRows.get(closedLineMotion(d.id))?.track.state === 'leaving',
    )
    folds[kind] = { total: inFold.size + leftFold.length, lines }
  }
  if (tab === 'needsYou')
    for (const g of NEEDS_YOU_GROUPS) stepFold(g.kind, v.needsYou.closed[g.list], settledInPlace(lists[g.list]))
  if (tab === 'findings') {
    const settled = settledInPlace(lists.findings)
    for (const kind of Object.keys(FINDING_GROUPS) as Finding['kind'][])
      stepFold(
        kind,
        v.findings.closed.filter(f => f.kind === kind),
        settled,
      )
  }
  if (prs) stepFold('pr', v.prs.closed, drawnPrIds(prs.blocks))

  return folds
}
