import type { ClientModule } from 'claude-code'

/**
 * A region that posts `pressKey` when a click anywhere on it comes up over it, and tints itself under the pointer and
 * while held there.
 */
export type PressAreaProps = {
  pressKey: string
  hover: string
  pressed: string
}

/** `isDown`: the left button went down here and has not come up. */
type State = { hover: boolean; isDown: boolean }

const PressArea: ClientModule<PressAreaProps, State> = (props, surface) => {
  const { Box } = surface.elements
  const hover = surface.state?.hover ?? false
  const isDown = surface.state?.isDown ?? false
  // Set on every call, so the listener reads this call's props.
  surface.onPointer(e => {
    const inside =
      e.type !== 'leave' && e.x >= 0 && e.x < surface.columns && e.y >= 0 && e.y < Math.max(1, surface.rows)
    const wasDown = surface.state?.isDown ?? false
    // A button goes down only inside the region. Moves past its edge arrive only while a button is held.
    const isStillDown = (e.type === 'down' && e.button === 'left') || (wasDown && e.type !== 'up' && e.type !== 'leave')
    if (inside !== (surface.state?.hover ?? false) || isStillDown !== wasDown)
      surface.setState({ hover: inside, isDown: isStillDown })
    if (e.type === 'up' && wasDown && inside) surface.post({ key: props.pressKey })
  })
  const fill = isDown && hover ? props.pressed : hover ? props.hover : null

  return Box({
    width: '100%',
    height: '100%',
    ...(fill ? { backgroundColor: fill, borderStyle: 'single', borderColor: '#0000' } : {}),
  })
}

export default PressArea
