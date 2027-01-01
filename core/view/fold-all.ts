import { listWaits } from './action-plan'
import { needsYouRows } from './needs-you'
import { openPrViews } from './pr-views'
import { prRowWaits } from './pr-rows'
import { isDecidedFold, withDecidedFoldedAll } from './decided-line'
import type { SessionView } from './session-view'
import { stepsFolds } from './steps-rows'
import type { ShownTab } from './tabs'

/** Every fold a tab draws, by kind of fold. */
type TabFolds = {
  /** The Status's fold lines, by id. */
  statusFolds: string[]
  /** The Status's folds that show open until a press, by id. Once pressed shut, `statusUnfolded` names them. */
  openAtFirst?: string[]
  /** The rows a person can collapse, by id. */
  rows: string[]
}

/** Which folds the person has open. A row is open unless `collapsed` names it. */
type FoldState = {
  statusUnfolded: readonly string[]
  collapsed: readonly string[]
}

/** The change that folds or opens every fold of a tab: each list as it should be saved, and the collapses that change. */
type FoldAllChange = {
  statusUnfolded: string[]
  collapses: { id: string; isCollapsed: boolean }[]
}

const statusFoldsOf = ({ steps }: SessionView): Omit<TabFolds, 'rows'> => {
  const turned = [steps.decided, steps.note].filter(fold => fold !== null)
  const idsOf = (isOpenAtFirst: boolean) => turned.filter(f => f.isOpenAtFirst === isOpenAtFirst).map(f => f.foldId)

  return { statusFolds: [...idsOf(false), ...stepsFolds(steps).map(f => f.id)], openAtFirst: idsOf(true) }
}

/** The folds `tab` draws in `view`. A row that has settled draws no collapse, so it is left out. */
export function tabFolds(view: SessionView, tab: ShownTab): TabFolds {
  const none: TabFolds = { statusFolds: [], rows: [] }
  if (tab === 'overview') return { ...none, ...statusFoldsOf(view) }
  if (tab === 'prs') {
    return {
      ...none,
      rows: prRowWaits(openPrViews(view.prs.drawn), view.lastActions).map(r => r.id),
    }
  }
  const live = new Set(
    (tab === 'needsYou' ? needsYouRows(view) : view.findings.rows).filter(r => r.state.is !== 'settled').map(r => r.id),
  )

  return {
    ...none,
    rows: listWaits(view)[tab].flatMap(r => (live.has(r.id) ? [r.id] : [])),
  }
}

/** Whether the Status draws fold `id` open. `statusUnfolded` names the folds pressed from the form they start in. */
export function isStatusFoldOpen(
  { openAtFirst = [] }: Pick<TabFolds, 'openAtFirst'>,
  { statusUnfolded }: Pick<FoldState, 'statusUnfolded'>,
  id: string,
): boolean {
  return openAtFirst.includes(id) !== statusUnfolded.includes(id)
}

/** Whether the person has any fold of the tab open. */
function isAnyFoldOpen(folds: TabFolds, state: FoldState): boolean {
  return (
    [...folds.statusFolds, ...(folds.openAtFirst ?? [])].some(id => isStatusFoldOpen(folds, state, id)) ||
    folds.rows.some(id => !state.collapsed.includes(id))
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
 * and `collapses` holds only the rows whose state changes. The choices under the line that counts them fold with it, and
 * stay as they are when it opens.
 */
export function foldAll(folds: TabFolds, state: FoldState, isOpening: boolean | null): FoldAllChange {
  const opening = isFoldAllOpening(isAnyFoldOpen(folds, state), isOpening)
  const pressed = opening ? folds.statusFolds : (folds.openAtFirst ?? [])
  const unpressed = opening ? (folds.openAtFirst ?? []) : folds.statusFolds
  const kept = state.statusUnfolded.filter(id => !unpressed.includes(id))
  const statusUnfolded = [...kept, ...pressed.filter(id => !kept.includes(id))]
  const hasChoices = [...pressed, ...unpressed].some(isDecidedFold)

  return {
    statusUnfolded: hasChoices ? withDecidedFoldedAll(statusUnfolded, opening) : statusUnfolded,
    collapses: folds.rows.flatMap(id =>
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
