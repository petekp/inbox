import { ENTER_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { entering, root } from './tab-state'
import { later } from './tab-host'
import { fade, glides, isRunning } from './tab-glide'

/** A group's empty note or Closed fold this draw brings in. */
export const NEW_END_LINE = '.group-empty:not(.leaving):not([data-shown]), .group-end .fold:not([data-shown])'

/**
 * A group's empty note or Closed fold that this draw brings in waits until its group's end has nearly grown to hold it,
 * then fades in. A fold takes no clicks while it waits. `drawn` holds the motion keys the last draw drew.
 */
export function showEndLines(drawn: ReadonlyMap<string, unknown>) {
  for (const line of root.querySelectorAll<HTMLElement>(NEW_END_LINE)) {
    line.dataset.shown = '1'
    const end = line.closest<HTMLElement>('[data-motion]')
    const key = end?.dataset.motion
    const g = end && key && drawn.has(key) ? glides.get(end) : undefined
    if (!g || !isRunning(g.anim) || g.to <= g.from.x) continue
    const wait = g.delay + enterDelayMs(g.to, g.from)
    const anim = fade(line, 0, 1, ENTER_FADE_MS, false, true, wait)
    line.style.pointerEvents = 'none'
    later(() => {
      if (anim.playState !== 'idle') line.style.pointerEvents = ''
    }, wait)
  }
}

/**
 * An Asks group's Closed list that a draw brings in under a fold already open grows in, as one its fold opens does.
 * `drawn` holds the motion keys the last draw drew, so a tab switch draws the list at once.
 */
export function enterNewLists(els: HTMLElement[], drawn: ReadonlyMap<string, unknown>) {
  for (const { dataset } of els) {
    const key = dataset.motion ?? ''
    const isNew = key.startsWith('closed-') && !drawn.has(key)
    if (isNew && drawn.has(`end-${key.slice('closed-'.length)}`)) entering.add(key)
  }
}
