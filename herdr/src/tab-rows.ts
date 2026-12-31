import type { RowWait } from '../../core/view/open-row'
import { shownComments } from '../../core/view/pr-ask-row'
import { prRowWaits, prThreadId } from '../../core/view/pr-rows'
import { openPrViews } from '../../core/view/pr-views'
import { isWaitingRow } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { isDrawnInPlace } from '../../core/view/timing'
import type { LookScreen, LookUi } from './draw'
import type { StopScreen } from './draw-stop'
import { ASK_GROUPS, FIND_GROUPS } from './row-groups'
import type { GroupKind } from './row-groups'

export type Group = { kind: GroupKind; title: string; rows: RowView[] }

/** The groups of Asks or of Finds, with the rows each draws in place. */
export function groupsOf(view: SessionView, tab: 'needsYou' | 'findings', shownSince: number): Group[] {
  if (tab === 'needsYou')
    return ASK_GROUPS.map(g => ({ ...g, rows: view.needsYou[g.list].filter(r => isDrawnInPlace(r, shownSince)) }))

  return FIND_GROUPS.map(g => ({
    ...g,
    rows: view.findings.rows.filter(r => r.finding?.kind === g.kind && isDrawnInPlace(r, shownSince)),
  }))
}

/** Whether `tab` has nothing of the page's own session, so the list of projects can fill it. */
export const isOwnTabEmpty = (
  view: SessionView,
  tab: 'needsYou' | 'findings',
  shownSince: number,
  stop: StopScreen | null,
): boolean => !(tab === 'needsYou' && stop !== null) && groupsOf(view, tab, shownSince).every(g => g.rows.length === 0)

const waitOf = (r: RowView, collapsed: readonly string[]): RowWait => ({
  id: r.id,
  isWaiting: isWaitingRow(r),
  isCollapsed: collapsed.includes(r.id),
  hasResponse: r.hasResponse,
})

/**
 * The rows a tab lists, in order, with the comments open under a PR's row in Asks, whether each waits on the person, and
 * whether the person collapsed it.
 */
export function rowWaits(screen: LookScreen, { tab, optionsShown }: Pick<LookUi, 'tab' | 'optionsShown'>): RowWait[] {
  const { view, shownSince } = screen
  const { collapsed, lastActions, prs } = view
  if (tab === 'overview') return []
  const comments = prRowWaits(openPrViews(prs.drawn), lastActions, collapsed)
  if (tab === 'prs') return comments
  const under = (row: RowView): RowWait[] => {
    const shown = shownComments(row, prs.drawn, { optionsShown, collapsed }, (pr, t) => prThreadId(pr, t))
    return comments.filter(c => shown.includes(c.id))
  }

  return groupsOf(view, tab, shownSince)
    .flatMap(g => g.rows)
    .flatMap(r => [waitOf(r, collapsed), ...under(r)])
}
