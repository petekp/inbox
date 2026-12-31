import { ENTER_FADE_MS } from '../../core/view/row-motion'
import { play } from './tab-glide'

type Shown = { all: string; name: string | null }

let shown: Shown | null = null

const isGoalText = (el: HTMLElement) => el.dataset.motion === 'goal-text'

const nameIn = (el: HTMLElement) => el.querySelector('h1')

const shownIn = (el: HTMLElement): Shown => ({ all: el.textContent, name: nameIn(el)?.textContent ?? null })

/**
 * Whether `el` is the goal's text and this draw changed its words, as Start this and Remove do. Its box then changes
 * height once the lines that leave have faded, as the rows under it do, so the page moves one way.
 */
export const isGoalTextNew = (el: HTMLElement): boolean =>
  isGoalText(el) && shown !== null && shownIn(el).all !== shown.all

/**
 * Fades in the goal's text, such as the line that says no goal is set, once the lines it replaces have left. They
 * leave as the draw's blocks do, after `waitMs`, so the two never show together. A name that stays, as when a
 * suggested goal starts, keeps showing.
 */
export function fadeGoalTextIn(els: HTMLElement[], waitMs: number) {
  const el = els.find(isGoalText)
  const last = shown
  shown = el ? shownIn(el) : null
  if (!el || !last || !shown || shown.all === last.all || waitMs <= 0) return
  const name = shown.name !== null && shown.name === last.name ? nameIn(el) : null
  const isKept = (part: Element) => name !== null && part.contains(name)
  const siblings = Array.from(name?.parentElement?.querySelectorAll<HTMLElement>(':scope > *') ?? [])
  const parts = name === null ? [el] : siblings.filter(part => !isKept(part))
  for (const part of parts)
    play(part, [{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS, delay: waitMs, fill: 'backwards' })
}
