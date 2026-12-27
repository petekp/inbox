import { isSteppedIn, partPt } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'

/** The attribute that sets a part one step in from its row's title. */
export const STEPPED_IN = { 'data-stepped-in': '' }

/**
 * The attributes of a part of an open row drawn `partGap` under the part `above`: its name, and that gap as its top
 * padding, which `--above` repeats for the tree's strokes. The space is padding, not a gap or a margin, so the row's
 * height grows smoothly when the panel mounts. It is inline, so no rule in the tab's CSS outranks it. A part that
 * `isSteppedIn` names also takes `STEPPED_IN`.
 */
export const partAttrs = (above: RowPart, part: Exclude<RowPart, 'title'>) => {
  const gap = `${partPt(above, part)}px`

  return { 'data-part': part, ...(isSteppedIn(part) ? STEPPED_IN : {}), style: { '--above': gap, paddingTop: gap } }
}
