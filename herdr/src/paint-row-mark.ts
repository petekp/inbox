import { div } from 'gpui-kit'
import type { ListItem } from './near-view'
import type { PageRow } from './paint-steps'
import { EDGE, END_SPACE } from './paint-theme'

const MARK = 'selected row mark'

/** `isMeasured` says the height at rest of the row it covers is known. */
type RowMark = PageRow & { isMeasured: boolean }

/** Keeps the mark from being a hair taller than the window at a zoom, where scrolling to it would never settle. */
const ROUNDING = 1

/**
 * An unseen child of the list over the selected row and the room the edge fades cover around it, which `j`, `k` and an
 * opened field scroll to. It is as tall as the row at rest, so the list scrolls to where the row ends up while it still opens. In
 * a list whose window is `room` high between its fades it is no taller than that, so a taller row shows from its top,
 * or while its field is open to its end, where the field and its buttons are.
 */
export function rowMark({ block, above, height = 0, isSettled }: ListItem, room: number | null): RowMark {
  const hasField = block.kind === 'row' && block.field !== null
  const shown = room === null ? height : Math.max(0, Math.min(height, Math.floor(room) - ROUNDING))
  const top = above - EDGE + (hasField ? height - shown : 0)
  const tall = EDGE + shown + END_SPACE

  return {
    key: MARK,
    isMeasured: isSettled && height > 0,
    draw: () =>
      div()
        .id(MARK)
        .flex_none()
        .mt(top)
        .h(tall)
        .mb(-top - tall),
  }
}

export const isMark = (row: PageRow): row is RowMark => row.key === MARK
