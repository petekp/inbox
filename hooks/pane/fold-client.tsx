import type { ClientElements, ClientModule } from 'claude-code'

import type { FillBox, OverCopy } from './client-copy'

export type FoldProps = {
  markCells: number
  label: string
  /** The label as units that wrap whole, each text with the color its mark has, or null for the theme's. Drawn in place of `label`. */
  units?: { text: string; color: string | null }[][]
  isUnfolded: boolean
  /** The fold's chevron, from `foldGlyph`. */
  chevron: string
  /** Lines of padding above and below the text. */
  padY: number
  /** The label and its chevron's estimated width in cells, never narrower than drawn, which sets where a click lands. */
  labelCells: number
  /** Cells the pill and its hit area reach past the label on each side. */
  pad: number
  /** The pill's Box props, `roundedFill(pad)`. */
  fill: FillBox
  /** Cells from the region's edge to the line's content: its transparent frame's border and the side padding it gets. */
  frameInsetCells: number
  /** A null color is the theme's own. */
  colors: { rest: string | null; text: string | null; hoverText: string | null; pressed: string | null }
  /**
   * Set on a Status line, whose frames keep their mark a cell clear of the text: the mark the line draws there, if any.
   */
  status?: { mark: { text: string; color: string | null } | null }
}

/** A no-break space, so a chevron never wraps onto a line of its own. */
const NO_BREAK = '\u00a0'

const markColumnCells = (props: FoldProps) => (props.status ? props.markCells + 1 : props.markCells)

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
  const label = props.units
    ? Box({
        flexDirection: 'row',
        flexWrap: 'wrap',
        children: props.units.map((unit, n) =>
          Box({
            flexDirection: 'row',
            flexShrink: 0,
            children: [
              ...unit.map(part =>
                Text({ ...((part.color ?? color) ? { color: part.color ?? color! } : {}), children: part.text }),
              ),
              ...(n === props.units!.length - 1
                ? [Text({ ...(color ? { color } : {}), children: `${NO_BREAK}${props.chevron}` })]
                : []),
            ],
          }),
        ),
      })
    : Text({ ...(color ? { color } : {}), children: `${props.label}${NO_BREAK}${props.chevron}` })

  return Box({
    flexDirection: 'row',
    borderStyle: 'single',
    borderColor: '#0000',
    paddingY: props.padY * padScale,
    ...(props.colors.rest ? { backgroundColor: props.colors.rest } : {}),
    children: [
      Box({
        width: markColumnCells(props),
        flexShrink: 0,
        children: props.status?.mark
          ? Text({
              ...(props.status.mark.color ? { color: props.status.mark.color } : {}),
              children: props.status.mark.text,
            })
          : [],
      }),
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
    if (
      next.hover !== (was?.hover ?? false) ||
      next.isDown !== (was?.isDown ?? false) ||
      next.isAll !== (was?.isAll ?? false)
    )
      surface.setState(next)
  }
  surface.onPointer(e => {
    if (e.type === 'leave') return set({ hover: false, isDown: false, isAll: false })
    // While a button is held, moves arrive past the region's edges too. `surface.rows` rounds the
    // padded height down, so the padding is added back. A pointer position is a whole cell, so the pill takes every cell
    // it overlaps.
    const pillLeft = props.frameInsetCells + markColumnCells(props) - props.pad
    const pillRight = Math.min(pillLeft + props.labelCells + 2 * props.pad, surface.columns - props.frameInsetCells)
    const inside = e.x + 1 > pillLeft && e.x < pillRight && e.y >= 0 && e.y < surface.rows + 2 * props.padY
    const was = { isDown: surface.state?.isDown ?? false, isAll: surface.state?.isAll ?? false }
    if (e.type === 'down' && e.button === 'left')
      set({ hover: inside, isDown: inside, isAll: inside && e.alt === true })
    else if (e.type === 'up') {
      set({ hover: inside, isDown: false, isAll: false })
      // The target comes from the drawn props, so a second click before the redraw asks for the same state.
      if (was.isDown && inside) surface.post({ isUnfolded: !props.isUnfolded, isAll: was.isAll })
    } else if (e.type === 'move' || e.type === 'enter') {
      set({ hover: inside, isDown: was.isDown, isAll: was.isAll })
    }
  })

  if (props.isOverCopy) surface.post({ isRunning: true })

  return foldTree(props, surface.elements, { hover, pressed: isDown && hover })
}

export default Fold
