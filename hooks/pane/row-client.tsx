import type { ClientElements, ClientModule } from 'claude-code'

import type { OverCopy } from './client-copy'

export type RowProps = {
  markCells: number
  sideCells: number
  before: string
  /** Already fitted to the lines the row shows. */
  title: string
  /** The title's tint, or null for the theme's own. */
  titleColor: string | null
  /** The row's status, drawn whole. A line feed starts a new line. */
  after: string
  /** Whether `after` takes lines of its own under the title, rather than following it on its line. */
  isAfterUnder: boolean
  /** How many characters lead `after` before the words of what the person sent, which wrap after them, or 0. */
  afterLead: number
  /** A muted line under the title and `after`, or empty for none. */
  note: string
  side: string
  /** Lines of padding above and below the text. */
  padY: number
  /** How many characters fit in a cell, counted low, so a clipped line does not wrap. */
  charsPerCell: number
  /** The region's width before its first layout, when `surface.columns` is still 0. */
  fallbackColumns: number
  /** A null color is the theme's own. */
  colors: {
    muted: string | null
    after: string | null
    afterHover: string | null
    side: string | null
    hover: string | null
    hoverText: string | null
    pressed: string | null
  }
}

/** `isDown`: the left button went down on the row and has not come up. `isAll`: Option was held as it went down. */
type State = { hover: boolean; isDown: boolean; isAll: boolean }

const MIN_TITLE = 12
/** How many pointer moves pass between two posts that tell the hooks module the pointer is still on the list. */
const MOVES_PER_POINTER_POST = 8
let movesSincePost = 0
const FRAME_CELLS = 4

function clipAtSpace(text: string, max: number): string {
  if (text.length <= max) return text
  const space = text.lastIndexOf(' ', max - 1)
  const head = space >= Math.min(MIN_TITLE, max) - 1 ? text.slice(0, space) : text.slice(0, max - 1)

  return `${head.trimEnd()}…`
}

/**
 * The row, drawn by the Client or, until the Client posts, by the pane with its own elements. `padScale` turns the
 * row's padding into the drawing's units.
 */
export function rowTree(
  props: RowProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { hover, pressed }: { hover: boolean; pressed: boolean },
  columns: number,
  padScale = 1,
) {
  const textCells = columns - FRAME_CELLS - props.markCells - props.sideCells
  const perLine = Math.floor(textCells * props.charsPerCell)
  const note = clipAtSpace(props.note, perLine)
  const background = pressed ? props.colors.pressed : hover ? props.colors.hover : null
  const isRaised = background !== null
  const color = (own: string | null) => (isRaised && props.colors.hoverText ? props.colors.hoverText : own)
  const ageColor = background ? props.colors.afterHover : props.colors.after
  const colored = (own: string | null) => {
    const c = color(own)
    return c ? { color: c } : {}
  }

  return Box({
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderStyle: 'single',
    borderColor: '#0000',
    paddingY: props.padY * padScale,
    ...(background ? { backgroundColor: background } : {}),
    children: [
      // The hooks module draws the row's mark over this region, hung into the frame's inset, which a Client clips.
      Box({ width: props.markCells, flexShrink: 0 }),
      Box({
        flexDirection: 'column',
        flexShrink: 1,
        flexGrow: 1,
        children: [
          Text({
            wrap: 'wrap',
            ...colored(props.titleColor),
            children: [
              ...(props.before ? [Text({ ...colored(props.colors.muted), children: props.before })] : []),
              props.title,
              ...(props.after && !props.isAfterUnder ? [Text({ ...colored(ageColor), children: props.after })] : []),
            ],
          }),
          ...(props.after && props.isAfterUnder
            ? props.after.split('\n').map((line, n) => {
                const lead = n === 0 ? props.afterLead : 0
                const words = Text({ wrap: 'wrap', ...colored(ageColor), children: line.slice(lead) })
                if (lead === 0) return words

                return Box({
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  children: [
                    Box({ flexShrink: 0, children: Text({ ...colored(ageColor), children: line.slice(0, lead) }) }),
                    Box({ flexShrink: 1, children: words }),
                  ],
                })
              })
            : []),
          ...(note
            ? [
                Text({
                  wrap: 'truncate-end',
                  ...colored(props.colors.muted),
                  children: note,
                }),
              ]
            : []),
        ],
      }),
      Box({
        width: props.sideCells,
        flexShrink: 0,
        flexDirection: 'row',
        justifyContent: 'flex-end',
        children: Text({ ...colored(props.colors.side), children: props.side }),
      }),
    ],
  })
}

const Row: ClientModule<RowProps & OverCopy, State> = (props, surface) => {
  const hover = surface.state?.hover ?? false
  const isDown = surface.state?.isDown ?? false
  // Reads the state when an event arrives: a down and an up can both arrive before the next call.
  const set = (next: State) => {
    const was = surface.state
    if (
      next.hover !== (was?.hover ?? false) ||
      next.isDown !== (was?.isDown ?? false) ||
      next.isAll !== (was?.isAll ?? false)
    )
      surface.setState(next)
  }
  // A press goes down here and acts when the button comes up over the row. Released elsewhere, it does nothing.
  surface.onPointer(e => {
    if (e.type === 'leave') return set({ hover: false, isDown: false, isAll: false })
    // While a button is held, moves arrive past the region's edges too. `surface.rows` rounds the
    // padded height down, as 1 for 1.5 lines, so the padding is added back.
    const inside = e.x >= 0 && e.x < surface.columns && e.y >= 0 && e.y < surface.rows + 2 * props.padY
    const was = { isDown: surface.state?.isDown ?? false, isAll: surface.state?.isAll ?? false }
    if (e.type === 'down' && e.button === 'left') set({ hover: true, isDown: true, isAll: e.alt === true })
    else if (e.type === 'up') {
      set({ hover: inside, isDown: false, isAll: false })
      if (was.isDown && inside) surface.post({ isAll: was.isAll })
    } else if (e.type === 'move' || e.type === 'enter') {
      set({ hover: inside, isDown: was.isDown, isAll: was.isAll })
      if (e.type === 'enter' || ++movesSincePost >= MOVES_PER_POINTER_POST) {
        movesSincePost = 0
        surface.post({ isPointer: true })
      }
    }
  })
  if (props.isOverCopy) surface.post({ isRunning: true })

  return rowTree(props, surface.elements, { hover, pressed: isDown && hover }, surface.columns || props.fallbackColumns)
}

export default Row
