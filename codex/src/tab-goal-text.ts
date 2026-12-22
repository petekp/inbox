import { ENTER_FADE_MS } from '../../core/view/row-motion'

let shownText: string | null = null

/**
 * Fades in the goal's text, such as the line that says no goal is set, once the lines it replaces have left. They
 * leave as the draw's blocks do, after `waitMs`, so the two never show together.
 */
export function fadeGoalTextIn(els: HTMLElement[], waitMs: number) {
  const el = els.find(row => row.dataset.motion === 'goal-text')
  const text = el?.textContent ?? null
  const isChanged = shownText !== null && text !== null && text !== shownText
  shownText = text
  if (!el || !isChanged || waitMs <= 0) return
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_FADE_MS, delay: waitMs, fill: 'backwards' })
}
