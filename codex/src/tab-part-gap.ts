import { isSteppedIn, partPt } from '../../core/view/row-parts'
import type { Connector, LowerPart, RowPart } from '../../core/view/row-parts'

/**
 * The attributes of a part of an open row drawn `partGap` under the part `above`: its name, and that gap as its top
 * padding, which `--above` repeats for the connector's strokes. The space is padding, not a gap or a margin, so the
 * row's height grows smoothly when the panel mounts. It is inline, so no rule in the tab's CSS outranks it. A part that
 * `isSteppedIn` names on a row with `connector` also takes `data-stepped-in`.
 */
export const partAttrs = (above: RowPart, part: LowerPart, connector: Connector = null) => {
  const gap = `${partPt(above, part)}px`

  return {
    'data-part': part,
    ...(part !== 'undo' && isSteppedIn(part, connector) ? { 'data-stepped-in': '' } : {}),
    style: { '--above': gap, paddingTop: gap },
  }
}
