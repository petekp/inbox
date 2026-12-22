import type { Element } from 'gpui-kit'
import { enterDelayMs } from '../../core/view/row-motion'
import { swapPartFade } from './block-swap'
import type { BlockSwapMotion } from './block-swap'
import type { Paint } from './paint-theme'
import { fadeEl } from './paint-parts'

/**
 * A block that changes whole, `el`, fading from its former form to its new one: the former form fades out, and the new
 * one shows nothing, or shows faint when the person's input brought it, until it measures at `height`, then fades in
 * once its box is within `slackPx` of that height, springing from `from` since `boxAt`. In a box that enters showing its content,
 * this fade takes the place of the box's own, so the two never set the same element's opacity. While that box still
 * opens and its content waits for the space, the new form fades in no sooner than the box's own content would,
 * `boxFadesAt`, since the box grows from where it is drawn and not from the former form's height.
 */
export function kindFadeEl(
  el: Element,
  key: string,
  s: BlockSwapMotion,
  size: { height: number | undefined; from: number | undefined; boxAt: number; slackPx: number | undefined },
  boxFadesAt: number | null | undefined,
  p: Paint,
): Element {
  const { height, from, boxAt, slackPx } = size
  const swapInAt = height === undefined ? null : boxAt + enterDelayMs(height, { x: from ?? height, v: 0 }, slackPx)
  const boxOpenAt = boxFadesAt === undefined ? swapInAt : boxFadesAt
  const inAt = swapInAt === null || boxOpenAt === null ? null : Math.max(swapInAt, boxOpenAt)
  const fade = swapPartFade(s, inAt)

  return fadeEl(el, `kind ${key}`, fade.opacity, fade, p)
}
