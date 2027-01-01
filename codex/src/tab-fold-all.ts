import { isDecidedFold } from '../../core/view/decided-line'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import { foldMove } from './tab-motion'
import { tabState } from './tab-state'
import { dispatch } from './tab-ui'

/** The motion key of a work fold's list. */
export const foldMotion = (id: string) => `status-${id}`

/**
 * The motion keys of the open folds' lists. The note on what changed and the line of choices are left out: what they
 * open to are lines of their own, which `stepStatus` steps.
 */
const openLists = (ui: UiState) =>
  new Set(
    ui.statusUnfolded.filter(id => id !== tabState.view?.steps.note?.foldId && !isDecidedFold(id)).map(foldMotion),
  )

/** Sends `events` to the controller, and moves the list of each fold they opened or shut as it draws. */
function sendFolds(events: UiEvent[]) {
  const before = openLists(tabState.ui)
  dispatch(events, { isDrawn: false })
  const after = openLists(tabState.ui)
  const changed = [...new Set([...before, ...after])].filter(m => before.has(m) !== after.has(m))
  const afterDraw = changed.map(m => foldMove(m, after.has(m), () => openLists(tabState.ui).has(m)))
  tabState.draw()
  for (const step of afterDraw) step()
}

/** Opens or shuts a Status fold. */
export const toggleStatusFold = (id: string) => sendFolds([{ type: 'status-fold', id, isOpen: null }])

/** A click on a fold that is open or not: with Option held it folds every fold of the tab, or opens them all. */
export const clickFold = (e: MouseEvent, isOpen: boolean, toggle: () => void) => {
  if (e.altKey) foldAllHere(!isOpen)
  else toggle()
}

/**
 * Folds every fold of the shown tab, or opens them all, as `isOpening` says, or with null by what is open now. Each fold
 * moves as it does when pressed alone.
 */
export const foldAllHere = (isOpening: boolean | null) => sendFolds([{ type: 'fold-all', isOpening }])
