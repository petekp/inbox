import { ENTER_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { root } from './tab-state'
import { fade, glides, isRunning } from './tab-glide'

/** A group's empty note this draw brings in. */
export const NEW_END_LINE = '.group-empty:not(.leaving):not([data-shown])'

/**
 * A group's empty note that this draw brings in waits until its group's end has nearly grown to hold it, then fades in.
 * `drawn` holds the motion keys the last draw drew.
 */
export function showEndLines(drawn: ReadonlyMap<string, unknown>) {
  for (const line of root.querySelectorAll<HTMLElement>(NEW_END_LINE)) {
    line.dataset.shown = '1'
    const end = line.closest<HTMLElement>('[data-motion]')
    const key = end?.dataset.motion
    const g = end && key && drawn.has(key) ? glides.get(end) : undefined
    if (!g || !isRunning(g.anim) || g.to <= g.from.x) continue
    const wait = g.delay + enterDelayMs(g.to, g.from)
    fade(line, 0, 1, ENTER_FADE_MS, false, true, wait)
  }
}
