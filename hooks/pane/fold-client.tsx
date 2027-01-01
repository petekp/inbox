import type { ClientElements, ClientModule } from 'claude-code'

import type { FillBox, OverCopy } from './client-copy'

export type FoldProps = {
  /** Cells from the line's content edge to its label. */
  textAt: number
  label: string
  isUnfolded: boolean
  /** The fold's chevron, from `foldGlyph`, or null for a line drawn with none. */
  chevron: string | null
  /** Lines of padding above the text, and under it. */
  padY: number
  padBelow: number
  /** The label and its chevron's estimated width in cells, never narrower than drawn, which sets where a click lands. */
  labelCells: number
  /** Cells the pill and its hit area reach past the label on each side. */
  pad: number
  /** The pill's Box props, `roundedFill(pad)`. */
  fill: FillBox
  /** Cells from the region's edge to the line's content: its transparent frame's border and the side padding it gets. */
  frameInsetCells: number
  /** Whether the pane hears when the pointer moves onto the line, or off it. */
  tellsPointer?: boolean
  /** A null color is the theme's own. */
  colors: { rest: string | null; text: string | null; hoverText: string | null; pressed: string | null }
}

/** A no-break space, so a chevron never wraps onto a line of its own. */
const NO_BREAK = '\u00a0'

/** What a fold's line says: its label, then its chevron if it has one. */
export const foldText = (label: string, chevron: string | null): string =>
  chevron === null ? label : `${label}${NO_BREAK}${chevron}`

/** `isDown`: the left button went down here and has not come up. `isAll`: Option was held as it went down. */
type State = { hover: boolean; isDown: boolean; isAll: boolean }

/**
 * The fold's line, drawn by the Client or, until the Client posts, by the pane with its own elements. `padScale` turns
 * the line's padding into the drawing's units.
 */
export function foldTree(
  props: FoldProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { hover, pressed }: { hover: boolean; pressed: boolean },
  padScale = 1,
  fill = props.fill,
) {
  const color = (hover || pressed) && props.colors.hoverText ? props.colors.hoverText : props.colors.text
  const label = Text({
    ...(color ? { color } : {}),
    wrap: 'wrap',
    children: foldText(props.label, props.chevron),
  })

  return Box({
    flexDirection: 'row',
    borderStyle: 'single',
    borderColor: '#0000',
    paddingTop: props.padY * padScale,
    paddingBottom: props.padBelow * padScale,
    ...(props.colors.rest ? { backgroundColor: props.colors.rest } : {}),
    children: [
      Box({ width: props.textAt, flexShrink: 0, children: [] }),
      Box({
        ...fill,
        marginLeft: -props.pad,
        flexShrink: 1,
        ...(pressed && props.colors.pressed ? { backgroundColor: props.colors.pressed } : {}),
        children: label,
      }),
    ],
  })
}

const Fold: ClientModule<FoldProps & OverCopy, State> = (props, surface) => {
  const hover = surface.state?.hover ?? false
  const isDown = surface.state?.isDown ?? false
  // Reads the state when an event arrives: two events can both arrive before the next call.
  const set = (next: State) => {
    const was = surface.state
    const isPointerMoved = next.hover !== (was?.hover ?? false)
    if (isPointerMoved && props.tellsPointer) surface.post({ isOnNote: next.hover })
    if (isPointerMoved || next.isDown !== (was?.isDown ?? false) || next.isAll !== (was?.isAll ?? false))
      surface.setState(next)
  }
  surface.onPointer(e => {
    if (e.type === 'leave') return set({ hover: false, isDown: false, isAll: false })
    // While a button is held, moves arrive past the region's edges too. `surface.rows` rounds the
    // padded height down, so the padding is added back. A pointer position is a whole cell, so the pill takes every cell
    // it overlaps.
    const pillLeft = props.frameInsetCells + props.textAt - props.pad
    const pillRight = Math.min(pillLeft + props.labelCells + 2 * props.pad, surface.columns - props.frameInsetCells)
    const inside = e.x + 1 > pillLeft && e.x < pillRight && e.y >= 0 && e.y < surface.rows + props.padY + props.padBelow
    const was = { isDown: surface.state?.isDown ?? false, isAll: surface.state?.isAll ?? false }
    if (e.type === 'down' && e.button === 'left')
      set({ hover: inside, isDown: inside, isAll: inside && e.alt === true })
    else if (e.type === 'up') {
      set({ hover: inside, isDown: false, isAll: false })
      if (was.isDown && inside) surface.post({ isUnfolded: !props.isUnfolded, isAll: was.isAll })
    } else if (e.type === 'move' || e.type === 'enter') {
      set({ hover: inside, isDown: was.isDown, isAll: was.isAll })
    }
  })

  if (props.isOverCopy) surface.post({ isRunning: true })

  return foldTree(props, surface.elements, { hover, pressed: isDown && hover })
}

export default Fold
