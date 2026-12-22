import type { SessionView } from '../../core/view/session-view'
import { shownTabs } from '../../core/view/tabs'
import { withUnshownReplies } from '../../core/view/unshown-press'
import type { UiState } from '../../core/view/ui-controller-types'
import { tabCells, type TabCell } from './draw'

/** A session's own tabs with their counts, which are blank until its file is read. */
export const ownTabCells = (view: SessionView | null, ui: UiState): TabCell[] =>
  view === null
    ? shownTabs().map(({ id, label, symbol }) => ({ id, label, symbol, badge: null, isSelected: id === ui.tab }))
    : tabCells({ view: withUnshownReplies(view, ui.pressesOut) }, ui.tab)

/** `own` after the Group tab, which counts the asks of the session and of every session it runs. */
export const withGroupTab = (own: TabCell[], asks: number, isGroupShown: boolean): TabCell[] => [
  {
    id: 'group',
    label: 'Group',
    symbol: '👥',
    badge: asks > 0 ? String(asks) : null,
    isSelected: isGroupShown,
  },
  ...own.map(cell => (isGroupShown ? { ...cell, isSelected: false } : cell)),
]
