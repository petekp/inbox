import type { ClientModule } from 'claude-code'

/** A region that posts `pressKey` when it is clicked anywhere and tints itself under the pointer and while held. */
export type PressAreaProps = {
  pressKey: string
  hover: string
  pressed: string
}

type State = { hover: boolean; pressed: boolean }

const PressArea: ClientModule<PressAreaProps, State> = (props, surface) => {
  const { Box } = surface.elements
  const hover = surface.state?.hover ?? false
  const pressed = surface.state?.pressed ?? false
  // Set on every call, so the listener reads this call's props.
  surface.onPointer(e => {
    const inside =
      e.type !== 'leave' && e.x >= 0 && e.x < surface.columns && e.y >= 0 && e.y < Math.max(1, surface.rows)
    // A button goes down only inside the region. Moves past its edge arrive only while a button is held.
    const isPress = e.type === 'down' && e.button === 'left'
    const held = isPress || (e.type !== 'up' && e.type !== 'leave' && (surface.state?.pressed ?? false))
    if (inside !== (surface.state?.hover ?? false) || held !== (surface.state?.pressed ?? false))
      surface.setState({ hover: inside, pressed: held })
    if (isPress) surface.post({ key: props.pressKey })
  })
  const fill = pressed ? props.pressed : hover ? props.hover : null

  return Box({
    width: '100%',
    height: '100%',
    ...(fill ? { backgroundColor: fill, borderStyle: 'single', borderColor: '#0000' } : {}),
  })
}

export default PressArea
