import type { ClientElements, ClientModule } from 'claude-code'

import type { OverCopy } from './client-copy'

export type ParentProps = {
  /** The name line in order: the name, the stall word, then the fold's chevron and count. */
  parts: { text: string; tone: PartTone; bold: boolean }[]
  /** Cells the fill and hit area reach past the text on each side. The Client's region starts this far before the text. */
  pad: number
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

type State = { hover: boolean; pressed: boolean }

/** A Status parent's name line, drawn by the Client or, until the Client posts, by the pane with its own elements. */
export function parentTree(
  props: ParentProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { hover, pressed }: State,
) {
  const colorOf = (tone: PartTone, isChevron: boolean) => {
    if ((hover || pressed) && isChevron && props.colors.hoverText) return props.colors.hoverText

    return tone === 'plain' ? null : props.colors[tone]
  }

  return Box({
    paddingLeft: props.pad,
    paddingRight: props.pad,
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
 * A Status parent's name line in the desktop pane. A click anywhere on it folds the parent's rows or opens them, and
 * hovering it brightens the chevron and count, the last part, and nothing else. Held down, the line takes the pressed
 * fill.
 */
const Parent: ClientModule<ParentProps & OverCopy, State> = (props, surface) => {
  const hover = surface.state?.hover ?? false
  const pressed = surface.state?.pressed ?? false
  const set = (next: State) => {
    if (next.hover !== (surface.state?.hover ?? false) || next.pressed !== (surface.state?.pressed ?? false))
      surface.setState(next)
  }
  surface.onPointer(e => {
    if (e.type === 'leave') return set({ hover: false, pressed: false })
    const inside = e.x >= 0 && e.x < surface.columns && e.y >= 0 && e.y < surface.rows
    if (e.type === 'down' && e.button === 'left') {
      set({ hover: true, pressed: true })
      surface.post({ isAll: e.alt === true })
    } else if (e.type === 'up') set({ hover: inside, pressed: false })
    else if (e.type === 'move' || e.type === 'enter') set({ hover: inside, pressed: surface.state?.pressed ?? false })
  })
  if (props.isOverCopy) surface.post({ isRunning: true })

  return parentTree(props, surface.elements, { hover, pressed })
}

export default Parent
