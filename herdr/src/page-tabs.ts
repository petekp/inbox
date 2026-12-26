import type { SessionView } from '../../core/view/session-view'
import { withUnshownReplies } from '../../core/view/unshown-press'
import type { UiState } from '../../core/view/ui-controller-types'
import { tabCells, type TabCell } from './draw'
import type { CoordinatorRows } from './draw-coordinator'

/** The tabs of a session's page, with the counts of the sessions it runs, from `under`. */
export const ownTabCells = (view: SessionView | null, under: CoordinatorRows | null, ui: UiState): TabCell[] =>
  tabCells(view && withUnshownReplies(view, ui.pressesOut), under, ui.tab)
