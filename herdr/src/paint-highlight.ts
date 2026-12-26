import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { Block } from './blocks'
import type { RowMotion } from './motion'
import { isCardName } from './card-block'
import { fillOf, hoverOf } from './paint-frame'
import { pressedOverOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { fadeEl } from './paint-parts'

/** Whether a row takes a click that selects or opens it, so it shows a hover. */
const isRowHoverable = (b: Block, m: RowMotion | undefined): boolean =>
  b.kind === 'row' && b.isSelectable && m?.state !== 'leaving' && m?.blockSwap?.isOut !== true && !isOpenRow(b)

/**
 * How a block's content box, `box`, draws the highlight of a selected row or of a session's name inside a card. A name
 * above a card draws its own (`cardNameEl`). The highlight is a layer
 * under the row, a box where the row's own fill is (`fillOf`), that fills the content box's height, so it
 * glides with the box. While the block enters or moves, the layer fades as the row does (`fade`), so it never runs ahead
 * of the box when the row's height changes. The layer draws the row's hover too, in place of the highlight, since both
 * colors are translucent. When the selection leaves the row, or
 * the row leaves, and no other row takes the selection, as when Dismiss settles the row or x closes it, the highlight
 * is a layer that fades out over `LEAVE_FADE_MS` from where it shows, as the row's lines do, so the row never looks
 * unselected before they go. A row whose layer shows nothing, as while its content waits to enter, draws no layer. A
 * selection that moves to another row moves at once. `name` names the layer as it names the box.
 */
export function highlightOf(
  b: Block,
  m: RowMotion | undefined,
  p: Paint,
  name: string,
  fade: (e: Element, id?: string) => Element,
  isSelectionTaken: boolean,
): { box: (e: Element) => Element; layers: Element[] } {
  const isHighlightable = b.kind === 'row' || (b.kind === 'card' && !isCardName(b))
  const isSelected = isHighlightable && b.isSelected
  const isHeld = isSelected && m?.state !== 'leaving'
  const isGliding = m?.box != null
  const fadeName = `highlight ${b.id}`
  const id = `highlight ${name}`
  const isLayerHidden = p.fades.elementShownOf(id, p.now) === 0
  const goesMs = !isHeld && !isSelectionTaken && !isLayerHidden ? LEAVE_FADE_MS : 0
  if (isHighlightable) p.fades.fade(fadeName, isHeld ? 1 : 0, goesMs, p.now, p.now)
  const isGoing =
    isHighlightable &&
    !isHeld &&
    Math.max(p.fades.shownOf(fadeName, p.now) ?? 0, p.fades.elementShownOf(id, p.now) ?? 0) > 0
  const highlighted = (e: Element) =>
    e
      .bg(p.t.selected)
      .when(isRowHoverable(b, m), h =>
        h.hover(s => s.bg(hoverOf(p))).active(s => s.bg(pressedOverOf(p.t, p.t.selected))),
      )
  const fill = fillOf(b, p)
  const layer = () =>
    div().id(id).absolute().top(fill.top).bottom_0().left(fill.left).right(fill.right).rounded(fill.radius)
  const goingLayer = () => fadeEl(layer().bg(p.t.selected), fadeName, 0, { duration: goesMs }, p, id)
  const layers = isHeld
    ? [isGliding ? fade(highlighted(layer()), id) : highlighted(layer())]
    : isGoing
      ? [goingLayer()]
      : []

  return { box: e => e, layers }
}
