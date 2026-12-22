import { readWakeAt } from '../../core/view/ui-controller-clock'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import type { SessionView } from '../../core/view/session-view'
import { NEXT_FRAME_MS } from './block-glide'
import type { moveRows } from './motion'
import { timeLeftNextAt } from './time-left'

/**
 * When the look next redraws for its own drawing: the next frame of a move, the next step of an Undo's fill, or the
 * start of a held fade or a held line's next step (`heldAt`). The shared controller's wake covers the rest, such as a
 * fold, a title tint's step and an Undo ending.
 */
export function nextDrawAt(now: number, moved: ReturnType<typeof moveRows>, heldAt: (number | null)[]): number | null {
  const isStarting = [...moved.motion.values()].some(m => m.isStart)
  const wakeAt = [
    isStarting ? now + NEXT_FRAME_MS : null,
    moved.nextAt,
    timeLeftNextAt(moved.blocks, now),
    ...heldAt,
  ].filter(at => at !== null)

  return wakeAt.length === 0 ? null : Math.min(...wakeAt)
}

type Timer = { cancel(): void }

type WakeContext<C> = { timer: { after(ms: number, fn: (cx: C) => void): Timer } }

/** What a wake uses of the look: its controller state, its session, and the wake it set last. */
type WakingLook<C> = {
  ui: UiState
  sessionId: string | null
  wake: { at: number; isRead: boolean; timer: Timer } | null
  load(sessionId: string, cx: C): void
  apply(events: UiEvent[], cx: C): void
}

/**
 * Sets the look's wake for the shared controller's `at`: a read when the controller wants the session read by then,
 * else a tick. A wake already set for the same time and kind stays.
 */
export function scheduleWake<C>(look: WakingLook<C>, at: number | null, view: SessionView, cx: WakeContext<C>): void {
  const readAt = at === null ? null : readWakeAt(look.ui, view, Date.now())
  const isRead = readAt !== null && at !== null && readAt <= at
  if (look.wake !== null && look.wake.at === at && look.wake.isRead === isRead) return
  look.wake?.timer.cancel()
  look.wake = null
  if (at === null) return
  const timer = cx.timer.after(Math.max(0, at - Date.now()), cx => {
    look.wake = null
    if (isRead && look.sessionId) look.load(look.sessionId, cx)
    else look.apply([{ type: 'tick' }], cx)
  })
  look.wake = { at, isRead, timer }
}
