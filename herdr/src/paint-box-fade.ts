import type { Element } from 'gpui-kit'
import { SLIDE_PX, slideOffset } from '../../core/view/row-motion'
import type { Block } from './blocks'
import type { RowMotion } from './block-motion'
import { LINE_HEIGHT, TEXT } from './paint-theme'
import type { Paint } from './paint-theme'
import { padOf } from './paint-gaps'
import { fadeEl, stillEl } from './paint-parts'
import { isCopyId } from './heights'

/** The space a line keeps above its letters. */
const LEADING_PX = (LINE_HEIGHT - TEXT) / 2

/**
 * How far block `b`'s content slides as it fades: `SLIDE_PX`, or the space above its first letters when that is less.
 * Its box clips it, so a longer slide would cut the tops of letters that still show.
 */
const slidePxOf = (b: Block): number => Math.min(SLIDE_PX, padOf(b) + LEADING_PX)

/**
 * How the box of block `b`, moving as `m` says, fades and slides its content, from `startsAt`, or at once when null:
 * in once the box is open and measured (`isMeasured`), and out otherwise. An unmeasured block the last draw left out
 * (`wasLeftOut`), as one scrolled into view mid-move, shows its content at once. The fade is named for the box, so the
 * connectors that fade with the block take it too. A block at rest draws its content whole. A row that closes or
 * settles while its content still fades in stops that fade and its slide where they are until `fadeStopsUntil`, then
 * fades on once its space is open, so the slide stays its share of the fade.
 */
export function boxFadeOf(b: Block, m: RowMotion | undefined, isMeasured: boolean, startsAt: number | null, p: Paint) {
  const isTakenAtOnce = !isMeasured && p.wasLeftOut(b.id)
  const isShown = m?.box === 'open' && m.isShown && (isMeasured || isTakenAtOnce)
  const isStopped = m?.fadeStopsUntil != null && p.now < m.fadeStopsUntil
  const key = m?.springId ?? b.id
  const isCopyLeaving = m?.state === 'leaving' && m.isStart && isShown && isCopyId(b.id)
  const previousKindOpacity = isCopyLeaving ? p.fades.shownOf(`kind ${key}`, p.now) : null
  const startAt = startsAt ?? p.now
  const glide = { duration: isTakenAtOnce ? 0 : (m?.fadeMs ?? 0), startsAt: startAt, isStopped }
  const slideGlide = { duration: glide.duration, delay: Math.max(0, startAt - p.now), easing: 'ease-out' as const }
  const name = `box ${key}`
  const opacity = previousKindOpacity ?? (isShown ? 1 : 0)
  const fade = (e: Element, id?: string): Element =>
    m?.box
      ? fadeEl(e, name, opacity, previousKindOpacity === null ? glide : { ...glide, duration: 0 }, p, id)
      : id === undefined
        ? e
        : stillEl(e, id, 1, p)
  const slide = (e: Element): Element => {
    if (!m?.box) return e
    const stoppedAt = isStopped ? p.fades.handedOf(name) : null
    const top = slideOffset(stoppedAt ?? (isShown ? 1 : 0), slidePxOf(b))

    return e
      .relative()
      .top(top)
      .transition('top', stoppedAt !== null ? { ...slideGlide, duration: 0 } : slideGlide)
  }

  return { m, isShown, fade, slide }
}
