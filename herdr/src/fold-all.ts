import { isFoldAllOpening } from '../../core/view/fold-all'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import type { UiState } from '../../core/view/ui-controller-types'
import type { Does } from './blocks'

/** The sections a Group or All page folds behind a heading, by the heading's block id. */
const SCOPED_FOLD_IDS: readonly string[] = ['all-prs', 'all-finds', SCOPED_QUIET_FOLD_ID]

/** Whether block `id` is a section a Group or All page folds behind a heading. */
export function isScopedFold(id: string): boolean {
  return SCOPED_FOLD_IDS.includes(id)
}

/** The folding sections among `blocks`, the blocks a Group or All page draws. */
export function scopedFoldsIn(blocks: readonly { id: string }[]): string[] {
  return blocks.flatMap(b => (isScopedFold(b.id) ? [b.id] : []))
}

/**
 * Applies a fold-all on a Group or All page to `open`, the sections the person has open. An Option-click names the way
 * by the section it clicked, in `isOpening`. A key names none, so it folds every section the page draws, `drawn`, while
 * any is open, and else opens them all. A section the page does not draw has no say.
 */
export function scopedFoldAll(open: Set<string>, drawn: readonly string[], isOpening: boolean | null): void {
  const opening = isFoldAllOpening(
    drawn.some(id => open.has(id)),
    isOpening,
  )
  for (const id of drawn) {
    if (opening) open.add(id)
    else open.delete(id)
  }
}

/**
 * Whether a click on the fold that button `does` stands for opens every fold of the tab (true) or folds them all
 * (false). Null when the button is no fold.
 */
export function foldClickOpens(does: Does, ui: Pick<UiState, 'unfolded' | 'statusUnfolded'>): boolean | null {
  if (does.is === 'collapse') return !does.isCollapsed
  if (does.is !== 'view') return null
  if ('closedFold' in does.change) return !ui.unfolded.includes(does.change.closedFold)
  if ('toggleFold' in does.change) return !ui.statusUnfolded.includes(does.change.toggleFold)

  return null
}
