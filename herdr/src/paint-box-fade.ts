import type { Element } from 'gpui-kit'
import { SLIDE_PX, slideOffset } from '../../core/view/row-motion'
import type { Block } from './blocks'
import type { RowMotion } from './block-motion'
import type { Paint } from './paint-theme'
import { fadeEl, stillEl } from './paint-parts'

/**
 * How the box of block `b`, moving as `m` says, fades and slides its content, from `startsAt`, or at once when null:
 * in once the box is open and measured (`isMeasured`), and out otherwise. The fade is named for the box, so the
 * connectors that fade with the block take it too. A block at rest draws its content whole. A row that closes or
 * settles while its content still fades in stops that fade and its slide where they are until `fadeStopsUntil`, then
 * fades on once its space is open, so the slide stays its share of the fade.
 */
export function boxFadeOf(b: Block, m: RowMotion | undefined, isMeasured: boolean, startsAt: number | null, p: Paint) {
  const isShown = m?.box === 'open' && m.isShown && isMeasured
  const isStopped = m?.fadeStopsUntil != null && p.now < m.fadeStopsUntil
  const startAt = startsAt ?? p.now
  const glide = { duration: m?.fadeMs ?? 0, startsAt: startAt, isStopped }
  const slideGlide = { duration: glide.duration, delay: Math.max(0, startAt - p.now), easing: 'ease-out' as const }
  const name = `box ${m?.springId ?? b.id}`
  const fade = (e: Element, id?: string): Element =>
    m?.box ? fadeEl(e, name, isShown ? 1 : 0, glide, p, id) : id === undefined ? e : stillEl(e, id, 1, p)
  const slide = (e: Element): Element => {
    if (!m?.box) return e
    const stoppedAt = isStopped ? p.fades.handedOf(name) : null
    const top = stoppedAt !== null ? slideOffset(stoppedAt) : isShown ? 0 : -SLIDE_PX

    return e
      .relative()
      .top(top)
      .transition('top', stoppedAt !== null ? { ...slideGlide, duration: 0 } : slideGlide)
  }

  return { m, isShown, fade, slide }
}
