import type { ClientElements, ClientModule } from 'claude-code'

import type { FillBox, OverCopy } from './client-copy'

export type TitleProps = {
  title: string
  /** The title's tint, or null for the theme's own. */
  titleColor: string | null
  /** Text after the title, such as a press's result, or empty for none. */
  after: string
  /** Whether `after` draws on lines of its own under the title, rather than beside it. A line feed starts a new line. */
  isAfterUnder: boolean
  /** How many characters lead `after` before the words of what the person sent, which wrap after them, or 0. */
  afterLead: number
  /** Cells the fill and hit area reach past the text on each side. The Client's region starts this far before the text. */
  pad: number
  /** The rounded fill's Box props, `roundedFill(pad)`. */
  fill: FillBox
  colors: { after: string | null; pressed: string | null; pressedText: string | null }
}

/** `isDown`: the left button went down here and has not come up. `isAll`: Option was held as it went down. */
type State = { hover: boolean; isDown: boolean; isAll: boolean }

/** The open row's title, drawn by the Client or, until the Client posts, by the pane with its own elements. */
export function titleTree(
  props: TitleProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { pressed }: { pressed: boolean },
  fill = props.fill,
) {
  const background = pressed ? props.colors.pressed : null
  const textColor = background !== null ? props.colors.pressedText : null
  const colored = (own: string | null) => {
    const c = textColor ?? own
    return c ? { color: c } : {}
  }

  const after = props.after ? [Text({ ...colored(props.colors.after), children: props.after })] : []

  return Box({
    flexDirection: 'column',
    ...fill,
    ...(background ? { backgroundColor: background } : {}),
    children: [
      Text({
        wrap: 'wrap',
        children: [
          Text({ bold: true, ...colored(props.titleColor), children: props.title }),
          ...(props.isAfterUnder ? [] : after),
        ],
      }),
      ...(props.isAfterUnder
        ? props.after.split('\n').map((line, n) => {
            const lead = n === 0 ? props.afterLead : 0
            const words = Text({ wrap: 'wrap', ...colored(props.colors.after), children: line.slice(lead) })
            if (lead === 0) return words

            return Box({
              flexDirection: 'row',
              alignItems: 'flex-start',
              children: [
                Box({
                  flexShrink: 0,
                  children: Text({ ...colored(props.colors.after), children: line.slice(0, lead) }),
                }),
                Box({ flexShrink: 1, children: words }),
              ],
            })
          })
        : []),
    ],
  })
}

/** The open row's title in the desktop pane. A click anywhere on it collapses the row, when the button comes up over it. */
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
    const inside = e.x >= 0 && e.x < surface.columns && e.y >= 0 && e.y < surface.rows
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

  return titleTree(props, surface.elements, { pressed: isDown && hover })
}

export default Title
