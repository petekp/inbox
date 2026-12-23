import { steppedIndex } from '../../core/view/action-plan'
import type { UiEvent } from '../../core/view/ui-controller-types'
import { openRowOf } from '../../core/view/ui-controller-selection'
import type { Block } from './blocks'
import { titleClickEvents } from './controller'
import type { LookContext } from './look-presses'
import type { ScopeContext } from './scope-context'
import type { ScopedList } from './scoped-list'
import type { SessionPage } from './session-page'

type RowContext = LookContext & ScopeContext

/** What one draw showed that a press or a key can act on. */
export type DrawnOn = {
  page: SessionPage
  /** All's list, which covers the page, or null. */
  list: ScopedList | null
  /** The rows of the sessions the page's session runs, with the ids of their blocks and buttons, or null. */
  runs: { list: ScopedList; ids: ReadonlySet<string> } | null
}

/** The list that has block or button `id`, or null for one of the page's own. */
export const listOf = ({ list, runs }: DrawnOn, id: string): ScopedList | null =>
  list ?? (runs?.ids.has(id) ? runs.list : null)

/**
 * A click on the title of the page's own row `id`. While the cursor is on a row of another session, the page draws no
 * row of its own open, so a click on the one the controller holds open only gives the page its cursor back.
 */
export function clickOwnTitle(
  { page, runs }: DrawnOn,
  { id, isCollapsed, isAll }: { id: string; isCollapsed: boolean; isAll: boolean },
  cx: RowContext,
): void {
  const isCursorElsewhere = runs !== null && runs.list.selectedKey !== null
  const view = page.viewAt(Date.now())
  const isHeldOpen = view !== null && openRowOf(page.ui, view, page.ui.tab) === id
  if (isCursorElsewhere && isHeldOpen && !isAll) {
    runs.list.yieldCursor()
    return cx.notify()
  }
  page.apply(titleClickEvents(page.ui, id, isCollapsed, isAll), cx)
}

/** The list that has the open text field, or null when the page has it or none is open. */
const typingListOf = ({ list, runs }: DrawnOn): ScopedList | null =>
  list ?? (runs !== null && runs.list.typing !== null ? runs.list : null)

/** The row whose text field is open in the lists of what was drawn, or `own`, the page's. */
export const typingIn = (on: DrawnOn, own: string | null): string | null => {
  const list = typingListOf(on)
  return list ? list.typing : own
}

/** Runs what a key does on the rows in `blocks`, on the page or the list that has the row it names. */
export function applyKeyEvent(on: DrawnOn, blocks: readonly Block[], event: UiEvent, cx: RowContext): void {
  if (event.type === 'step') return stepRows(on, blocks, event, cx)
  const list =
    event.type === 'collapse' ? listOf(on, event.id) : event.type === 'close-field' ? typingListOf(on) : on.list
  if (list) list.apply(event, cx)
  else on.page.apply([event], cx)
}

/** Moves the cursor to the next row of `event.ids`, drawn in `blocks`, whichever session's it is. */
function stepRows(
  { page, list, runs }: DrawnOn,
  blocks: readonly Block[],
  event: Extract<UiEvent, { type: 'step' }>,
  cx: RowContext,
): void {
  if (list) return list.apply(event, cx)
  if (runs === null) return page.apply([event], cx)
  const { ids, by } = event
  const at = ids.findIndex(id => blocks.some(b => b.kind === 'row' && b.id === id && b.isSelected))
  const from = ids[at]
  const to = ids[steppedIndex(at, by, ids.length)]
  if (to === undefined) return
  if (runs.ids.has(to)) return runs.list.stepRow([to], by, cx)
  const isFromOwn = from !== undefined && !runs.ids.has(from)
  const own = ids.filter(id => !runs.ids.has(id))
  page.apply([isFromOwn ? { ...event, ids: own } : { type: 'select', tab: page.ui.tab, id: to, by: 'key' }], cx)
}
