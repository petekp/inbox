import type { ClientElements, ClientModule } from 'claude-code'

import type { FillBox, OverCopy } from './client-copy'

export type ParentProps = {
  /** The name line in order: the name, the stall word, then the fold's chevron and count. */
  parts: { text: string; tone: PartTone; bold: boolean }[]
  /** Cells the fill and hit area reach past the text on each side. The Client's region starts this far before the text. */
  pad: number
  /** The rounded fill's Box props, `roundedFill(pad)`. */
  fill: FillBox
  /** A null color is the theme's own. */
  colors: {
    muted: string | null
    faint: string | null
    needsYou: string | null
    hoverText: string | null
    pressed: string | null
  }
}

type PartTone = 'plain' | 'muted' | 'faint' | 'needsYou'

/** `isDown`: the left button went down here and has not come up. `isAll`: Option was held as it went down. */
type State = { hover: boolean; isDown: boolean; isAll: boolean }

/** A Status parent's name line, drawn by the Client or, until the Client posts, by the pane with its own elements. */
export function parentTree(
  props: ParentProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { hover, pressed }: { hover: boolean; pressed: boolean },
  fill = props.fill,
) {
  const colorOf = (tone: PartTone, isChevron: boolean) => {
    if ((hover || pressed) && isChevron && props.colors.hoverText) return props.colors.hoverText

    return tone === 'plain' ? null : props.colors[tone]
  }

  return Box({
    ...fill,
    ...(pressed && props.colors.pressed ? { backgroundColor: props.colors.pressed } : {}),
    children: Text({
      wrap: 'wrap',
      children: props.parts.map((p, n) => {
        const color = colorOf(p.tone, n === props.parts.length - 1)

        return Text({ ...(p.bold ? { bold: true } : {}), ...(color ? { color } : {}), children: p.text })
      }),
    }),
  })
}

/**
 * A Status parent's name line in the desktop pane. A click anywhere on it folds the parent's rows or opens them, as the
 * button comes up over it. Hovering it brightens the chevron and count, the last part, and nothing else. Held down, the
 * line takes the pressed fill while the pointer stays on it.
 */
const Parent: ClientModule<ParentProps & OverCopy, State> = (props, surface) => {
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

  return parentTree(props, surface.elements, { hover, pressed: isDown && hover })
}

export default Parent
