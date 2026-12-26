import { shownMilestones } from './status-folds'
import { listWaits } from './action-plan'
import { openPrViews } from './pr-views'
import { prRowWaits } from './pr-rows'
import type { SessionView } from './session-view'
import type { StatusRow } from './status-page'
import type { ShownTab } from './tabs'

/** Every fold a tab draws, by kind of fold. */
type TabFolds = {
  /** The Status's work folds, by id. */
  statusFolds: string[]
  /** The Status parents that fold their rows behind their name, by id. */
  parents: string[]
  /** The ones of `parents` inside a work fold, which show only while that fold is open. */
  parentsInWorkFolds?: string[]
  /** The rows a person can collapse, by id. */
  rows: string[]
}

/** Which folds the person has open. A row or parent is open unless `collapsed` names it. */
type FoldState = {
  statusUnfolded: readonly string[]
  collapsed: readonly string[]
}

/** The change that folds or opens every fold of a tab: each list as it should be saved, and the collapses that change. */
type FoldAllChange = {
  statusUnfolded: string[]
  collapses: { id: string; isCollapsed: boolean }[]
}

const statusFoldsOf = (view: SessionView): Omit<TabFolds, 'rows'> => {
  const page = view.statusPage
  const milestones = shownMilestones(page.goal)
  const rows = [...milestones.flatMap(m => m.rows), ...page.rows]
  const workFolds = rows.filter(r => r.kind === 'work-fold')
  const parentsIn = (list: readonly StatusRow[]) =>
    list.filter(r => r.kind === 'subject' && r.foldCount > 0).map(r => r.id)
  const inWorkFolds = parentsIn(workFolds.flatMap(f => f.rows))
  const parentIds = [...milestones.filter(m => m.foldCount > 0).map(m => m.id), ...parentsIn(rows), ...inWorkFolds]

  return {
    statusFolds: workFolds.map(f => f.id),
    parents: [...new Set(parentIds)],
    parentsInWorkFolds: inWorkFolds,
  }
}

/** The folds `tab` draws in `view`. A row that has settled draws no collapse, so it is left out. */
export function tabFolds(view: SessionView, tab: ShownTab): TabFolds {
  const none: TabFolds = { statusFolds: [], parents: [], rows: [] }
  if (tab === 'overview') return { ...none, ...statusFoldsOf(view) }
  if (tab === 'prs') {
    return {
      ...none,
      rows: prRowWaits(openPrViews(view.prs.drawn), view.lastActions).map(r => r.id),
    }
  }
  const live = new Set(
    (tab === 'needsYou' ? [...view.needsYou.questions, ...view.needsYou.tasks] : view.findings.rows)
      .filter(r => r.state.is !== 'settled')
      .map(r => r.id),
  )

  return {
    ...none,
    rows: listWaits(view)[tab].flatMap(r => (live.has(r.id) ? [r.id] : [])),
  }
}

/** Whether the person has any fold of the tab open where it shows: a parent in a shut work fold does not count. */
function isAnyFoldOpen(folds: TabFolds, state: FoldState): boolean {
  const isOpen = (id: string) => !state.collapsed.includes(id)
  const shownParents = folds.parents.filter(id => !folds.parentsInWorkFolds?.includes(id))

  return (
    folds.statusFolds.some(id => state.statusUnfolded.includes(id)) ||
    shownParents.some(isOpen) ||
    folds.rows.some(isOpen)
  )
}

/**
 * Which way a fold-all goes: the way `isOpening` names, as a click on a fold does. A key names none, so it folds every
 * fold while any is open, and else opens them all.
 */
export function isFoldAllOpening(isAnyOpen: boolean, isOpening: boolean | null): boolean {
  return isOpening ?? !isAnyOpen
}

/**
 * What it takes to open every fold of the tab, or fold every one. The lists keep the folds of other tabs as they were,
 * and `collapses` holds only the rows and parents whose state changes.
 */
export function foldAll(folds: TabFolds, state: FoldState, isOpening: boolean | null): FoldAllChange {
  const opening = isFoldAllOpening(isAnyFoldOpen(folds, state), isOpening)
  const set = <T>(list: readonly T[], these: readonly T[]) =>
    opening ? [...list, ...these.filter(t => !list.includes(t))] : list.filter(t => !these.includes(t))
  const collapsible = [...folds.parents, ...folds.rows]

  return {
    statusUnfolded: set(state.statusUnfolded, folds.statusFolds),
    collapses: collapsible.flatMap(id =>
      state.collapsed.includes(id) === opening ? [{ id, isCollapsed: !opening }] : [],
    ),
  }
}

/**
 * `foldAll` for the folds `tab` draws in `view`, from the folds as drawn. `isOpening` is the direction a click on a
 * fold names. A key names none, so it folds every fold while any is open, and else opens them all.
 */
export function foldAllOn(
  view: SessionView,
  tab: ShownTab,
  drawn: FoldState,
  isOpening: boolean | null,
): FoldAllChange {
  return foldAll(tabFolds(view, tab), drawn, isOpening)
}
