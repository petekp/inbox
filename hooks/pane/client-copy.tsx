import type { PaneBase } from './pane-context'
import { paneState } from '../mod/mod-state'
import { DESKTOP_FRAME_BORDER_CELLS, DESKTOP_FRAME_BORDER_LINES } from './pane-sizes'

/**
 * The desktop app draws a new Client only after the pane's own elements, 20 to 580 ms late, and each close and open
 * gives the pane new Clients. Until a Client posts, the pane draws a copy of it with its own Box and Text, from the
 * same drawing function. The Client lies over that copy and draws itself there from its first render, so it takes clicks
 * at once. Its first post drops the copy. The app can show a Client's new props a frame after the pane's own elements,
 * so the Client never waits on its props to draw: the region never empties, and for a frame the copy and the Client
 * draw the same text in the same place.
 */
export type OverCopy = { isOverCopy: boolean }

/** A Client's vertical padding in the pane's padding units: in the pane a padding of 1 is half a line, in a Client a whole line. */
export const PANE_PAD_PER_CLIENT_PAD = 2

/**
 * The Box props of a rounded fill on desktop, in a Client's units. The Claude app rounds a Box's fill only inside a
 * `single` border, which is 1 pt wide. The fill takes the border out of its padding at the sides and gives it back with
 * a negative margin above and below, so its text and its height stay where they would.
 */
export type FillBox = ReturnType<typeof roundedFill>

/** A rounded fill that reaches `pad` cells past its text on each side. */
export function roundedFill(pad: number) {
  return {
    borderStyle: 'single' as const,
    borderColor: '#0000',
    paddingLeft: pad - DESKTOP_FRAME_BORDER_CELLS,
    paddingRight: pad - DESKTOP_FRAME_BORDER_CELLS,
    paddingY: 0,
    marginTop: -DESKTOP_FRAME_BORDER_LINES,
    marginBottom: -DESKTOP_FRAME_BORDER_LINES,
  }
}

/** `fill` in the pane's own units, for the copy the pane draws until the Client posts. */
export const inPaneUnits = (fill: FillBox): FillBox => ({
  ...fill,
  marginTop: fill.marginTop * PANE_PAD_PER_CLIENT_PAD,
  marginBottom: fill.marginBottom * PANE_PAD_PER_CLIENT_PAD,
})

/** The Clients the desktop drawing being built names, or null outside one. */
let drawnClients: Set<string> | null = null

export function startClientDrawing() {
  drawnClients = new Set()
}

/**
 * A Client the drawing left out has no instance any more, so it is new again when a later drawing names it, and a
 * settled row no longer holds it (`held-clients.tsx`).
 */
export function endClientDrawing() {
  if (drawnClients === null) return
  for (const key of paneState.runningClients) if (!drawnClients.has(key)) paneState.runningClients.delete(key)
  for (const key of paneState.shownClients.keys()) if (!drawnClients.has(key)) paneState.shownClients.delete(key)
  drawnClients = null
}

/** Whether the Client under `key` has not posted since it was drawn. */
export function isClientNew(key: string): boolean {
  drawnClients?.add(key)

  return !paneState.runningClients.has(key)
}

/**
 * A Client and, while it is new, the pane's copy of it. The copy takes the room. The Client lies over it, as tall as
 * what it draws, since a Client takes no height from an absolute Box, so a click lands on it once it draws. Once it
 * posts, the Client stands alone: the engine keeps an instance by its key, wherever the drawing puts it.
 */
export function withCopy(Box: PaneBase['Box'], isNew: boolean, client: JSX.Element, copy: () => JSX.Element) {
  if (!isNew) return client

  return (
    <Box position="relative" width="100%">
      <Box width="100%" flexDirection="column">
        {copy()}
      </Box>
      <Box position="absolute" top={0} left={0} width="100%">
        {client}
      </Box>
    </Box>
  )
}
