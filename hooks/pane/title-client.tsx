import type { ClientElements, ClientModule } from 'claude-code'

import type { OverCopy } from './client-copy'

export type TitleProps = {
  markCells: number
  sideCells: number
  title: string
  /** The title's tint, or null for the theme's own. */
  titleColor: string | null
  /** Muted text after the title, such as a press's result, or empty for none. */
  after: string
  /** Whether `after` draws on lines of its own under the title, rather than beside it. A line feed starts a new line. */
  isAfterUnder: boolean
  /** The row's age, drawn in the side column. */
  side: string
  /** Lines of padding above the text, which the fill and the hit area cover. */
  padTop: number
  colors: {
    muted: string | null
    side: string | null
    hover: string | null
    hoverText: string | null
    pressed: string | null
  }
}

/** `isDown`: the left button went down here and has not come up. `isAll`: Option was held as it went down. */
type State = { hover: boolean; isDown: boolean; isAll: boolean }

/**
 * The open row's title line across the row's whole width, drawn by the Client or, until the Client posts, by the pane
 * with its own elements. `padScale` turns the padding into the drawing's units.
 */
export function titleTree(
  props: TitleProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { hover, pressed }: { hover: boolean; pressed: boolean },
  padScale = 1,
) {
  const background = pressed ? props.colors.pressed : hover ? props.colors.hover : null
  const textColor = background !== null ? props.colors.hoverText : null
  const colored = (own: string | null) => {
    const c = textColor ?? own
    return c ? { color: c } : {}
  }

  const after = props.after ? [Text({ ...colored(props.colors.muted), children: props.after })] : []

  return Box({
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderStyle: 'single',
    borderColor: '#0000',
    paddingTop: props.padTop * padScale,
    paddingBottom: 0,
    ...(background ? { backgroundColor: background } : {}),
    children: [
      // The hooks module draws the row's mark over this region, as it does over a closed row's.
      Box({ width: props.markCells, flexShrink: 0 }),
      Box({
        flexDirection: 'column',
        flexShrink: 1,
        flexGrow: 1,
        minWidth: 0,
        children: [
          Text({
            wrap: 'wrap',
            children: [
              Text({ bold: true, ...colored(props.titleColor), children: props.title }),
              ...(props.isAfterUnder ? [] : after),
            ],
          }),
          ...(props.isAfterUnder
            ? props.after
                .split('\n')
                .map(line => Text({ wrap: 'wrap', ...colored(props.colors.muted), children: line }))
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

/**
 * The open row's title line in the desktop pane. A click anywhere on it, the mark, the age and the padding above
 * included, collapses the row when the button comes up over it.
 */
const Title: ClientModule<TitleProps & OverCopy, State> = (props, surface) => {
  const hover = surface.state?.hover ?? false
  const isDown = surface.state?.isDown ?? false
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
    // `surface.rows` rounds the padded height down, so the padding is added back.
    const inside = e.x >= 0 && e.x < surface.columns && e.y >= 0 && e.y < surface.rows + props.padTop
    const was = { isDown: surface.state?.isDown ?? false, isAll: surface.state?.isAll ?? false }
    if (e.type === 'down' && e.button === 'left') set({ hover: true, isDown: true, isAll: e.alt === true })
    else if (e.type === 'up') {
      set({ hover: inside, isDown: false, isAll: false })
      if (was.isDown && inside) surface.post({ isAll: was.isAll })
    } else if (e.type === 'move' || e.type === 'enter') {
      set({ hover: inside, isDown: was.isDown, isAll: was.isAll })
    }
  })
  if (props.isOverCopy) surface.post({ isRunning: true })

  return titleTree(props, surface.elements, { hover, pressed: isDown && hover })
}

export default Title
