import { withSentArrived } from '../../core/runtime/session-turns'
import { withQueuedUnconfirmed } from '../../core/view/press-reducer'
import { queuedSentAt } from '../../core/view/timing'
import type { LastAction } from '../../types'
import type { SessionState } from './state'
import { userMessagesSince } from './transcript'

/**
 * How long a message sits in the rollout before the rollout, not the hook, settles its press. A hook that sees the
 * message runs within moments, and a press it has not matched by then never will.
 */
export const ROLLOUT_ARRIVAL_AFTER_MS = 10_000

/** How long a message can stay queued while no turn runs. Codex starts a turn for a queued message within moments. */
export const QUEUE_LOST_AFTER_MS = 60_000

/**
 * Marks unconfirmed each queued message that no turn took while Codex sat idle, as when the person deleted it from
 * Codex's queue or its arrival went unmatched. One Inbox keeps, or a hook gave, was never in that queue.
 */
export function withLostQueue(s: SessionState, now: number): SessionState {
  if (s.presence.isTurnRunning) return s
  const outsideQueue = new Set([...(s.kept ?? []), ...(s.handovers ?? []).map(h => h.deliveryId)])
  const isOutsideQueue = ({ delivery }: LastAction) =>
    delivery?.state === 'queued' && delivery.id !== undefined && outsideQueue.has(delivery.id)
  const isLost = (a: LastAction) =>
    !isOutsideQueue(a) && now - Math.max(queuedSentAt(a), s.presence.lastReplyAt ?? 0) >= QUEUE_LOST_AFTER_MS
  const lastActions = withQueuedUnconfirmed(s.lastActions, isLost)
  const hasLost = Object.entries(lastActions).some(([id, a]) => a !== s.lastActions[id])

  return hasLost ? { ...s, lastActions } : s
}

/**
 * Marks arrived each press message the rollout saved as a user message, at or after its press, that no hook matched.
 * A message `codex queue` puts into a running turn can reach the rollout with changed whitespace or without a prompt hook.
 */
export async function withRolloutArrivals(s: SessionState, now: number): Promise<SessionState> {
  const remoteTexts = new Set(s.sent.filter(send => (send.commandIds?.length ?? 0) > 0).map(send => send.text.trim()))
  const isKept = (x: SessionState['sent'][number]) => x.deliveryId !== null && s.kept?.includes(x.deliveryId)
  const waiting = s.sent.filter(
    x =>
      !isKept(x) && x.row !== null && x.pressedAt !== null && x.phase === 'accepted' && !remoteTexts.has(x.text.trim()),
  )
  if (waiting.length === 0) return s
  const since = Math.min(...waiting.map(x => x.pressedAt ?? now))
  const saved = (await userMessagesSince(s.transcriptPath, since)).filter(m => now - m.at >= ROLLOUT_ARRIVAL_AFTER_MS)

  return waiting.reduce((acc, x) => {
    const isSaved = saved.some(m => m.text === x.text.trim() && m.at >= (x.pressedAt ?? 0))

    return isSaved ? withSentArrived(acc, x.text) : acc
  }, s)
}
