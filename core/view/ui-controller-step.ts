import { steppedIndex } from './action-plan'
import { prMarkId, prRowWaits } from './pr-rows'
import { openPrViews } from './pr-views'
import type { SessionView } from './session-view'
import { selectedOf, selectRow } from './ui-controller-selection'
import type { UiState } from './ui-controller-types'

/**
 * Where j or k starts from while the cursor is on a PR's block, which most looks leave out of `ids`: between the rows
 * drawn before the block's own rows and those drawn after its title. Null while the cursor is on no open PR's block.
 */
function stepStartOnPr(view: SessionView, id: string, by: 1 | -1, ids: string[]): number | null {
  const prs = openPrViews(view.prs.drawn)
  const at = prs.findIndex(pr => prMarkId(pr.ref) === id)
  if (at < 0) return null
  const rowsOf = (views: typeof prs) => new Set(prRowWaits(views, view.lastActions).map(r => r.id))
  const [before, after] = [rowsOf(prs.slice(0, at)), rowsOf(prs.slice(at))]
  const firstAfter = ids.findIndex(x => after.has(x))
  const gap = firstAfter >= 0 ? firstAfter : ids.findLastIndex(x => before.has(x)) + 1

  return by === 1 ? gap - 1 : gap
}

/** j or k: the next or previous id in the look's own selectable order. */
export function stepSelection(ui: UiState, view: SessionView, by: 1 | -1, ids: string[], now: number): UiState {
  const selected = selectedOf(ui, view, ui.tab) ?? ''
  const listedAt = ids.indexOf(selected)
  const at = listedAt < 0 ? (stepStartOnPr(view, selected, by, ids) ?? listedAt) : listedAt
  const next = steppedIndex(at, by, ids.length)

  const id = ids[next]

  return id === undefined ? ui : selectRow(ui, view, ui.tab, id, 'key', now)
}
