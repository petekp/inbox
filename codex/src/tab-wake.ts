import { isMoving, moveMs } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { tabState, drawnRows, root } from './tab-state'
import { later, cancelTimer } from './tab-host'
import { reducedMotion } from './tab-motion'
import { hasScrolledSince, scrollToNearest } from './tab-scroll'
import { heldAfterEndsAt } from './tab-held-after'

/**
 * Scrolls the open row, or the PR block `id` names, into view, and again once its height has come to rest unless the
 * person has scrolled since.
 */
export function revealRow(id: string) {
  if (tabState.isDisposed) return
  const reveal = () => {
    if (tabState.isDisposed) return
    const open = [...root.querySelectorAll('.row.selected')].find(r => !r.closest('.form-left'))
    const prBlock = [...root.querySelectorAll<HTMLElement>('.pr-entry')].find(b => b.dataset.id === id)
    const row = open ?? prBlock?.querySelector('.pr-head')
    if (row) scrollToNearest(row, !reducedMotion.matches)
  }
  const revealedAt = performance.now()
  reveal()
  if (!reducedMotion.matches) later(() => !hasScrolledSince(revealedAt) && reveal(), HEIGHT_SETTLE_MS)
}

const TIMER_SLACK_MS = 50

let moveWake: { at: number; timer: ReturnType<typeof later> } | null = null

/** Draws the tab again once its next row move, or its next held status's fade out, has ended. */
export function wakeForMoves() {
  const now = Date.now()
  const held = heldAfterEndsAt()
  const ends = [
    ...[...drawnRows.values()].flatMap(({ track: t }) => (isMoving(t.state) ? [t.since + moveMs(t)] : [])),
    ...(held === null ? [] : [held]),
  ]
  if (ends.length === 0) return
  const at = Math.min(...ends) + TIMER_SLACK_MS
  if (moveWake && moveWake.at <= at) return
  if (moveWake) cancelTimer(moveWake.timer)
  moveWake = {
    at,
    timer: later(() => {
      moveWake = null
      tabState.draw()
    }, at - now),
  }
}
