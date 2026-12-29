import type { Session } from '../../types'
import type { SessionHost } from './session-host'

/**
 * What the messages held for Cancel wait for once its window ends, on a host that keeps them itself: `turn` lets each go
 * to `deliver` as a message of its own, for the running turn, and `message` holds them for the person's next message,
 * since they stopped the agent. Null sends them as every other host does.
 */
export type HeldWaits<S extends Session> = {
  waitsFor?(s: S, message: string): 'turn' | 'message' | null
  /** Whether the person stopped the last turn, so nothing may start one until they write. */
  isStopped?(s: S): boolean
}

/** The person typed a message that a waiting one did not go beside, so it goes as a message of its own. */
export function withWaitsEnded<S extends Session>(s: S): S {
  const ended = Object.entries(s.lastActions).flatMap(([id, last]) => {
    if (last.delivery?.state !== 'held' || !last.delivery.waitsForMessage) return []
    const { waitsForMessage: _waited, ...delivery } = last.delivery

    return [[id, { ...last, delivery }] as const]
  })

  return ended.length === 0 ? s : { ...s, lastActions: { ...s.lastActions, ...Object.fromEntries(ended) } }
}

/** Marks the held messages whose Cancel window has passed as waiting for the person's next message, when they do. */
export async function withWaitsMarked<S extends Session>(
  host: HeldWaits<S> & Pick<SessionHost<S>, 'now' | 'update'>,
  current: S,
): Promise<S> {
  const now = await host.now()
  const marked = (s: S): S => {
    const waiting = Object.entries(s.lastActions).flatMap(([id, last]) => {
      const { delivery } = last
      if (delivery?.state !== 'held' || delivery.waitsForMessage || delivery.until > now) return []
      if (host.waitsFor?.(s, delivery.message) !== 'message') return []

      return [[id, { ...last, delivery: { ...delivery, waitsForMessage: true as const } }] as const]
    })
    if (waiting.length === 0) return s

    return { ...s, lastActions: { ...s.lastActions, ...Object.fromEntries(waiting) } }
  }

  return marked(current) === current ? current : host.update(marked)
}
