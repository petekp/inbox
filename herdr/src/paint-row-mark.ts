import { div } from 'gpui-kit'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { isSliding, type Arrival } from './arrival'
import type { ListItem } from './near-view'
import type { PageRow } from './paint-page'
import { EDGE, END_SPACE } from './paint-theme'
import { AT_ONCE_SPRING } from './unseen-space'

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

/**
 * The mark of a row on its way to its place (`Arrival`), before its anchor, or before the row itself where the list
 * leaves the anchor out. It is as tall as the window, so scrolling to it puts that row as far down the window as it is
 * down the mark. The mark slides, and the list with it, while the row's own place holds. A
 * list that scrolls down stops at the mark's end, so what the mark is short of the window goes above it there. Each
 * arrival has a mark of its own, since a spring goes on from where the last slide of its element ended.
 */
export function arrivalMark({ above, block }: ListItem, arrival: Arrival): RowMark {
  const isAnchor = block.id === arrival.anchorId
  const { from, to } = isAnchor ? arrival : { from: arrival.restsAt, to: arrival.restsAt }
  const { height } = arrival
  const slide = to !== null && isSliding(arrival) ? from - to : 0
  const tall = Math.max(0, Math.floor(height) - ROUNDING)
  const shortBy = arrival.isDown ? height - tall : 0
  const top = above - (slide === 0 ? (to ?? from) : from) + shortBy

  return {
    key: MARK,
    isMeasured: to !== null,
    draw: () =>
      div()
        .id(`${MARK} ${arrival.begunAt}`)
        .flex_none()
        .relative()
        .top(slide)
        .spring('top', slide === 0 ? AT_ONCE_SPRING : HEIGHT_SPRING)
        .mt(top)
        .h(tall)
        .mb(-top - tall),
  }
}

export const isMark = (row: PageRow): row is RowMark => row.key === MARK
