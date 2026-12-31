import type { ClientModule } from 'claude-code'

/** Posts while the desktop app shows the pane: at once, then every `everyMs`. The app stops its timer with the pane. */
type SightProps = { everyMs: number }

const Sight: ClientModule<SightProps, 'posting'> = (props, surface) => {
  const post = () => surface.post({ isInSight: true })
  if (surface.state === undefined) {
    surface.setState('posting')
    surface.every(props.everyMs, post)
    post()
  }

  return surface.elements.Box({})
}

export default Sight
