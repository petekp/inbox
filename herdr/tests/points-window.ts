import { PRESS_GUARD_MS } from '../../core/view/timing'
import { type Panel, found, later } from './agents'
import {
  type Painted,
  StandInField,
  allOf,
  copyPlace,
  hostTasks,
  keysHolder,
  nodeOf,
  rendered,
  standInContext,
  typeIn,
} from './gpui-stand-in'
import { overlays } from './overlay-stand-in'

const SETTLED_MS = 200

export type Window = ReturnType<typeof openWindow>

export function openWindow(panel: Panel) {
  const [shown] = overlays
  if (shown === undefined) throw new Error('no window is open')
  const [overlay, props] = shown
  const paneProps = copyPlace.props
  copyPlace.props = { ...props, overlay }
  const Look = panel.panel.constructor as new () => typeof panel.panel
  const view = new Look()
  const cx = standInContext('window')
  view.init(undefined, cx as never)
  copyPlace.props = paneProps
  const draw = (): Painted => {
    const root = rendered(() => nodeOf(view.render(cx as never))) as Painted
    hostTasks().runNext()

    return root
  }
  const settled = (): Painted => {
    for (let draws = 0; draws < 4; draws += 1) {
      panel.drawAsked()
      draw()
      later(SETTLED_MS)
    }

    return draw()
  }
  settled()
  const eventOf = (key?: string) => ({
    key,
    keystroke: key,
    click_count: 1,
    modifiers: { shift: false, control: false, alt: false, platform: false, function: false },
  })
  const click = (id: string) => {
    later(PRESS_GUARD_MS + 1)
    const target = found(draw(), id)
    if (target.isDisabled) throw new Error(`${id} takes no press`)
    cx.isStopped = false
    for (let at: Painted | null = target; at !== null && !cx.isStopped; at = at.parent) at.click?.(eventOf(), cx)
    settled()
  }
  const press = (key: string) => {
    const root = draw()
    const bound = cx.bindings.find(b => b.keystroke === key)
    if (bound)
      allOf(root)
        .find(n => n.actions.has(bound.action))
        ?.actions.get(bound.action)?.({}, cx)
    else
      allOf(root)
        .find(n => n.keyDown !== null)
        ?.keyDown?.(eventOf(key), cx)
    settled()
  }
  const field = () => {
    const holder = keysHolder()

    return holder instanceof StandInField ? holder : null
  }
  const type = (text: string) => {
    settled()
    const open = field()
    if (open === null) throw new Error('no comment field has the keys')
    typeIn(open, text)
  }

  return {
    draw,
    settled,
    click,
    press,
    field,
    type,
    caughtUp: async () => {
      panel.drawAsked()
      await panel.settle()
      settled()
      await panel.settle()
    },
    close: () => view.close(),
    has: (id: string) => allOf(settled()).some(n => n.id === id),
    texts: () => allOf(settled()).flatMap(n => (n.text ? [n.text] : [])),
  }
}
