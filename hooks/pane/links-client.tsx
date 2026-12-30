import type { ClientElements, ClientModule } from 'claude-code'

import type { FillBox, OverCopy } from './client-copy'

/** `isOut`: its press is out, so it draws dim and does not highlight under the pointer. */
type ClientLink = { key: string; label: string; width: number; isOut?: boolean }

export type LinksProps = {
  /** Each link's `width` is its label's estimated width in cells, which sets where a click lands and where a line wraps. */
  links: ClientLink[]
  /** Cells between two links' drawn labels. Each link draws at its label's own width, so every gap is this. */
  gap: number
  /** Cells a link's fill and hit area reach past its label on each side. The region starts this far before the first label. */
  pad: number
  /** Each link's rounded fill's Box props, `roundedFill(pad)`. */
  fill: FillBox
  /** Cells a line keeps free past its links' estimated widths when it decides where to wrap. */
  slack: number
  /** The links sit at the right end of their region. Each region holds one line of them. */
  isAtEnd?: true
  /** The region's width before its first layout, when `surface.columns` is still 0. */
  fallbackColumns: number
  /** While the row ignores clicks, as just after it opens, no label brightens under the pointer. */
  isGuarded: boolean
  /** A null color is the theme's own. */
  colors: { rest: string | null; hover: string | null; pressed: string | null }
}

/** The link under the pointer, and the link a press went down on while its button stays down. */
type State = { hover: string | null; downOn: string | null }

/** The cells the links take on one line, which the pane gives the Client's region before it shrinks to its line. */
export function linksRegionWidth(props: LinksProps) {
  return Math.ceil(
    props.links.reduce(
      (sum, l) => sum + l.width + 2 * props.pad + props.slack,
      fillGap(props) * (props.links.length - 1),
    ),
  )
}

/**
 * Splits the links into lines no wider than `columns`, counting `slack` past each link. A link wider than a line gets a
 * line of its own.
 */
function linkLines(props: LinksProps, columns: number): ClientLink[][] {
  const lines: ClientLink[][] = []
  let used = 0
  for (const link of props.links) {
    const line = lines.at(-1)
    const width = link.width + 2 * props.pad + props.slack
    if (line && used + fillGap(props) + width <= columns) {
      line.push(link)
      used += fillGap(props) + width
    } else {
      lines.push([link])
      used = width
    }
  }

  return lines
}

/** Cells between two links' fills. */
const fillGap = (props: LinksProps) => props.gap - 2 * props.pad

/**
 * The link under cell `x` of line `y`: its fill, its label's estimated width and `pad` on each side, and half the gap to
 * each neighbour's fill. A label draws at its real width, which its estimate can miss by a few points, so the half gaps
 * keep the whole drawn fill clickable.
 */
function linkAt(props: LinksProps, columns: number, x: number, y: number): string | null {
  const line = linkLines(props, columns)[y] ?? []
  const lineWidth = line.reduce((sum, l) => sum + l.width + 2 * props.pad, fillGap(props) * (line.length - 1))
  let left = props.isAtEnd ? Math.max(0, columns - lineWidth) : 0
  for (const link of line) {
    const right = left + link.width + 2 * props.pad
    if (x >= left - fillGap(props) / 2 && x < right + fillGap(props) / 2) return link.key
    left = right + fillGap(props)
  }

  return null
}

/** The links, drawn by the Client or, until the Client posts, by the pane with its own elements. */
export function linksTree(
  props: LinksProps,
  { Box, Text }: Pick<ClientElements, 'Box' | 'Text'>,
  { hover, pressed }: { hover: string | null; pressed: string | null },
  columns: number,
  fill = props.fill,
) {
  return Box({
    flexDirection: 'column',
    children: linkLines(props, columns).map((line, i) =>
      Box({
        key: `line-${i}`,
        flexDirection: 'row',
        ...(props.isAtEnd ? { justifyContent: 'flex-end' as const } : {}),
        gap: fillGap(props),
        children: line.map(link => {
          const isLive = !props.isGuarded && !link.isOut
          const isHovered = link.key === hover && isLive
          const isPressed = link.key === pressed && isLive && props.colors.pressed !== null
          const color = isHovered || isPressed ? props.colors.hover : props.colors.rest

          return Box({
            key: link.key,
            flexShrink: 0,
            ...fill,
            ...(isPressed && props.colors.pressed ? { backgroundColor: props.colors.pressed } : {}),
            children: Text({
              ...(color ? { color } : {}),
              ...(link.isOut ? { dimColor: true } : {}),
              wrap: 'truncate-end',
              children: link.label,
            }),
          })
        }),
      }),
    ),
  })
}

/** The link held down with the pointer still on it, which draws the held fill. */
const heldOn = (state: State | undefined) =>
  state?.downOn != null && state.downOn === state.hover ? state.downOn : null

const Links: ClientModule<LinksProps & OverCopy, State> = (props, surface) => {
  const columns = surface.columns || props.fallbackColumns
  // Set on every call, so the listener reads this call's props; a later call replaces it.
  // A press goes down on a link and acts when the button comes up over that same link.
  surface.onPointer(e => {
    const at =
      e.type === 'leave' || e.y < 0 || e.y >= Math.max(1, surface.rows) ? null : linkAt(props, columns, e.x, e.y)
    const downOn = surface.state?.downOn ?? null
    const isHeld = e.type === 'enter' || e.type === 'move'
    const next = {
      hover: at,
      downOn: e.type === 'down' && e.button === 'left' ? at : isHeld ? downOn : null,
    }
    if (next.hover !== (surface.state?.hover ?? null) || next.downOn !== downOn) surface.setState(next)
    if (e.type === 'up' && downOn !== null && at === downOn) surface.post({ key: at })
  })
  if (props.isOverCopy) surface.post({ isRunning: true })

  return linksTree(
    props,
    surface.elements,
    { hover: surface.state?.hover ?? null, pressed: heldOn(surface.state) },
    columns,
  )
}

export default Links
