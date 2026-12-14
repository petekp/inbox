import { isFoldAllOpening } from '../../core/view/fold-all'
import type { UiState } from '../../core/view/ui-controller-types'
import type { Does } from './blocks'

/** The sections a Group or All page folds behind a heading, by the heading's block id. */
const SCOPED_FOLD_IDS: readonly string[] = ['all-prs', 'all-finds', 'scoped-quiet']

/** The folding sections among `blocks`, the blocks a Group or All page draws. */
export function scopedFoldsIn(blocks: readonly { id: string }[]): string[] {
  return blocks.flatMap(b => (SCOPED_FOLD_IDS.includes(b.id) ? [b.id] : []))
}

/**
 * Whether a fold-all by key on a Group or All page opens the sections it draws, `drawn`, with `open` the sections the
 * person has open. A section the page does not draw has no say.
 */
export function scopedFoldAllOpens(open: ReadonlySet<string>, drawn: readonly string[]): boolean {
  return isFoldAllOpening(
    drawn.some(id => open.has(id)),
    null,
  )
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
