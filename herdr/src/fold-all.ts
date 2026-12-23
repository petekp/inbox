import { isFoldAllOpening } from '../../core/view/fold-all'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import type { UiState } from '../../core/view/ui-controller-types'
import type { Block, Does } from './blocks'

/** The sections Group or All folds behind a heading, by the heading's block id. */
const SCOPED_FOLD_IDS: readonly string[] = ['all-prs', 'all-finds', SCOPED_QUIET_FOLD_ID]

/** Whether block `id` is a section Group or All folds behind a heading. */
export function isScopedFold(id: string): boolean {
  return SCOPED_FOLD_IDS.includes(id)
}

/** The folding sections and cards among `blocks`, the blocks Group or All draws. */
export function scopedFoldsIn(blocks: readonly Block[]): string[] {
  return blocks.flatMap(b => (isScopedFold(b.id) || (b.kind === 'card' && b.toggle !== null) ? [b.id] : []))
}

/**
 * Whether a fold-all on Group or All opens the folds the page draws, `drawn`. An Option-click names the way by the fold
 * it clicked, in `isOpening`. A key names none, so it folds them all while any is open, and else opens them all.
 */
export const scopedFoldAllOpens = (
  drawn: readonly string[],
  isOpen: (id: string) => boolean,
  isOpening: boolean | null,
): boolean => isFoldAllOpening(drawn.some(isOpen), isOpening)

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
