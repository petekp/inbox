import { isFoldAllOpening, isStatusFoldOpen, tabFolds } from '../../core/view/fold-all'
import type { SessionView } from '../../core/view/session-view'
import type { UiState } from '../../core/view/ui-controller-types'
import type { Block, Does } from './blocks'

/** The fold that a button with `does` opens or shuts in place, or null when it does anything else. */
export const foldOf = (does: Does | undefined): string | null =>
  does?.is === 'view' && 'toggleFold' in does.change ? does.change.toggleFold : null

function foldIn(b: Block): string | null {
  if (b.kind === 'fold') return foldOf({ is: 'view', change: b.change })

  return b.kind === 'goal' || b.kind === 'work' ? foldOf(b.toggle?.does) : null
}

/** The folds among `blocks`, the blocks All draws. */
export const scopedFoldsIn = (blocks: readonly Block[]): string[] =>
  blocks.map(foldIn).filter((id): id is string => id !== null)

/**
 * Applies a fold-all on All to `open`, the folds the person has open. An Option-click names the way by the fold it
 * clicked, in `isOpening`. A key names none, so it folds every one the page draws, `drawn`, while any is open, and else
 * opens them all. A fold the page does not draw has no say.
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
 * Whether a click on the fold that button `does` stands for, on the Status of `view`, opens every fold of the tab
 * (true) or folds them all (false). Null when the button is no fold.
 */
export function foldClickOpens(does: Does, ui: Pick<UiState, 'statusUnfolded'>, view: SessionView): boolean | null {
  const id = foldOf(does)

  return id === null ? null : !isStatusFoldOpen(tabFolds(view, 'overview'), ui, id)
}
