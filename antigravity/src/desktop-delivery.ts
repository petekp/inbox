import type { SendOutcome } from '../../core/runtime/session-presses'
import { checkedPressOf } from '../../core/view/held-pr-press'
import type { PendingMessage } from '../../core/view/mcp-tab'
import type { Session } from '../../types'
import { LEFT_REASON } from './deliver'

/** How long a dispatched message waits for `inbox_delivery` or `PreInvocation` before settling as unconfirmed. */
const DISPATCH_TIMEOUT_MS = 20_000
/** How long an accepted message holds back the next message waiting for `PreInvocation` to start its turn. */
const ARRIVAL_WAIT_MS = 10_000
const PANE_CLOSED_REASON = 'The Inbox pane is closed.'
const UNCONFIRMED_REASON = 'The Inbox pane did not confirm delivery.'

type DesktopHolding = Session & { sessionId: string; endedAt: number | null; tabSeenAt: number; writtenAt?: number }

type QueuedEntry = {
  deliveryId: string
  text: string
  enqueuedAt: number
  enqueuedWrittenAt: number
  seenInSaved: boolean
  dispatchedAt: number | null
  wasDispatched: boolean
  check: 'none' | 'due' | 'running'
}

type DesktopDeliveryOptions<S extends DesktopHolding> = {
  now?: () => number
  after?: (ms: number, fn: () => void) => () => void
  /** Whether the desktop pane has polled recently enough to accept a new outbound message. */
  isTabOpen?: (s: S, now: number) => boolean
  /** How long a never-dispatched message waits after the last pane poll before refusing it. */
  closedAfterMs?: number
  /** Why a press on a PR that waited for a turn must not go any more, or null when it still applies. */
  refusalOf?: (message: { deliveryId: string; text: string }) => Promise<string | null>
}

/**
 * Per-conversation outbound delivery queue for the Antigravity desktop app, where press messages leave the server
 * via `pendingMessages` on `inbox_press` / `inbox_view` responses and the iframe sends them over SEP-1865 `ui/message`.
 * Each message is offered at most once, and messages wait while a turn is running (or while an accepted head still
 * awaits `PreInvocation`) so Done notices and replies keep uniform turn boundaries.
 */
export function desktopDelivery<S extends DesktopHolding>(opts: DesktopDeliveryOptions<S> = {}) {
  const now = opts.now ?? Date.now
  const after = opts.after
  const isTabOpen = opts.isTabOpen
  const closedAfterMs = opts.closedAfterMs ?? 15_000
  const queue: QueuedEntry[] = []
  const waiters = new Map<string, { resolve: (outcome: SendOutcome) => void; wasDispatched: boolean }>()
  const enqueueListeners = new Set<(deliveryId: string) => void>()
  let awaitingArrival: { deliveryId: string; since: number } | null = null
  let lastSeenAt = 0
  let cancelExpiry: (() => void) | null = null
  let cancelDispatchTimeout: (() => void) | null = null
  let isStopped = false

  const clearExpiry = () => {
    cancelExpiry?.()
    cancelExpiry = null
  }

  const clearDispatchTimeout = () => {
    cancelDispatchTimeout?.()
    cancelDispatchTimeout = null
  }

  const settle = (deliveryId: string, outcome: SendOutcome) => {
    const idx = queue.findIndex(e => e.deliveryId === deliveryId)
    if (idx !== -1) {
      if (idx === 0) clearDispatchTimeout()
      queue.splice(idx, 1)
    }
    if (awaitingArrival?.deliveryId === deliveryId && outcome.state !== 'accepted') awaitingArrival = null
    const waiter = waiters.get(deliveryId)
    if (!waiter) return
    waiters.delete(deliveryId)
    if (!isStopped) waiter.resolve(outcome)
    if (!queue.some(e => !e.wasDispatched)) clearExpiry()
  }

  const refuseUndispatched = (): string[] => {
    const stale = queue.filter(e => !e.wasDispatched).map(e => e.deliveryId)
    for (const id of stale) settle(id, { state: 'rejected', reason: PANE_CLOSED_REASON })
    return stale
  }

  const scheduleExpiry = () => {
    clearExpiry()
    if (isStopped || !after || !isTabOpen || !queue.some(e => !e.wasDispatched)) return
    const at = now()
    const elapsed = lastSeenAt > 0 ? at - lastSeenAt : closedAfterMs
    const waitMs = Math.max(0, closedAfterMs - elapsed)
    cancelExpiry = after(waitMs, () => {
      cancelExpiry = null
      if (isStopped || !queue.some(e => !e.wasDispatched)) return
      const currentAt = now()
      if (lastSeenAt === 0 || currentAt - lastSeenAt >= closedAfterMs) {
        refuseUndispatched()
        return
      }
      scheduleExpiry()
    })
  }

  const scheduleDispatchTimeout = (deliveryId: string, dispatchedAt: number) => {
    clearDispatchTimeout()
    if (isStopped || !after) return
    const waitMs = Math.max(0, DISPATCH_TIMEOUT_MS - (now() - dispatchedAt))
    cancelDispatchTimeout = after(waitMs, () => {
      cancelDispatchTimeout = null
      if (isStopped) return
      const head = queue[0]
      if (head && head.deliveryId === deliveryId && head.wasDispatched)
        settle(deliveryId, { state: 'unconfirmed', reason: UNCONFIRMED_REASON })
    })
  }

  const noteSeen = (at: number): void => {
    if (at > lastSeenAt) lastSeenAt = at
  }

  const deliver = (s: S, text: string, deliveryId: string): Promise<SendOutcome> => {
    noteSeen(s.tabSeenAt)
    if (isStopped || s.endedAt !== null) return Promise.resolve({ state: 'rejected', reason: LEFT_REASON })
    if (isTabOpen && !isTabOpen(s, now())) return Promise.resolve({ state: 'rejected', reason: PANE_CLOSED_REASON })
    const outcome = new Promise<SendOutcome>(resolve => waiters.set(deliveryId, { resolve, wasDispatched: false }))
    if (!queue.some(e => e.deliveryId === deliveryId))
      queue.push({
        deliveryId,
        text,
        enqueuedAt: now(),
        enqueuedWrittenAt: s.writtenAt ?? 0,
        seenInSaved: s.sent.some(x => x.deliveryId === deliveryId),
        dispatchedAt: null,
        wasDispatched: false,
        check: s.presence.isTurnRunning || queue.length > 0 ? 'due' : 'none',
      })
    scheduleExpiry()
    for (const listener of enqueueListeners) listener(deliveryId)

    return outcome
  }

  /** Resolves when `deliver` enqueues a message, or when the returned unsubscribe runs. */
  const onEnqueue = (listener: (deliveryId: string) => void): (() => void) => {
    enqueueListeners.add(listener)
    return () => enqueueListeners.delete(listener)
  }

  /** Refuses undispatched queued entries if the pane was already stale before a fresh poll arrived. */
  const expireIfClosed = (s: S, at: number): string[] => {
    if (isStopped || !isTabOpen || isTabOpen(s, at)) return []
    return refuseUndispatched()
  }

  /**
   * Reconciles the queue against a newly saved session state: a dispatched message previously seen in `s.sent` that
   * has disappeared arrived via `PreInvocation`, an ended session rejects every remaining message, and a closed pane
   * rejects undispatched entries.
   */
  const onSaved = (s: S): void => {
    noteSeen(s.tabSeenAt)
    if (isStopped) return
    if (s.endedAt !== null) {
      const ids = [...new Set([...queue.map(e => e.deliveryId), ...waiters.keys()])]
      for (const id of ids) settle(id, { state: 'rejected', reason: LEFT_REASON })
      awaitingArrival = null
      return
    }
    const awaiting = awaitingArrival
    if (awaiting && !s.sent.some(x => x.deliveryId === awaiting.deliveryId)) awaitingArrival = null
    const arrived: string[] = []
    for (const e of queue) {
      const inSent = s.sent.some(x => x.deliveryId === e.deliveryId)
      if (inSent) {
        e.seenInSaved = true
        continue
      }
      const isFresh = s.writtenAt === undefined || s.writtenAt >= e.enqueuedWrittenAt
      if (e.wasDispatched && e.seenInSaved && isFresh) arrived.push(e.deliveryId)
    }
    for (const id of arrived) settle(id, { state: 'accepted', queuedId: null })
    if (isTabOpen && !isTabOpen(s, now())) refuseUndispatched()
  }

  const checkInBackground = async (entry: QueuedEntry): Promise<void> => {
    entry.check = 'running'
    try {
      const reason = (await opts.refusalOf?.(entry)) ?? null
      if (reason !== null) settle(entry.deliveryId, { state: 'rejected', reason })
      else if (entry.check === 'running') entry.check = 'none'
    } catch {
      entry.check = 'due'
    }
  }

  /** The next ready message for the iframe to send via `ui/message`, offered at most once in FIFO order. */
  const pendingFor = (s: S, at: number): PendingMessage[] => {
    if (isStopped || s.endedAt !== null) return []
    onSaved(s)
    if (s.presence.isTurnRunning) {
      for (const e of queue) if (!e.wasDispatched) e.check = 'due'
      return []
    }
    const awaiting = awaitingArrival
    if (awaiting) {
      const stillInSent = s.sent.some(x => x.deliveryId === awaiting.deliveryId)
      if (stillInSent && at - awaiting.since < ARRIVAL_WAIT_MS) return []
      awaitingArrival = null
    }
    const head = queue[0]
    if (!head) return []
    if (head.wasDispatched) {
      if (head.dispatchedAt !== null && at - head.dispatchedAt >= DISPATCH_TIMEOUT_MS)
        settle(head.deliveryId, { state: 'unconfirmed', reason: UNCONFIRMED_REASON })
      return []
    }
    const isPrPressUnchecked = head.check !== 'none' && checkedPressOf(s, head) !== null
    if (opts.refusalOf && isPrPressUnchecked) {
      if (head.check === 'due') void checkInBackground(head)
      return []
    }
    head.dispatchedAt = at
    head.wasDispatched = true
    const waiter = waiters.get(head.deliveryId)
    if (waiter) waiter.wasDispatched = true
    if (!queue.some(e => !e.wasDispatched)) clearExpiry()
    scheduleDispatchTimeout(head.deliveryId, at)

    return [{ deliveryId: head.deliveryId, text: head.text }]
  }

  /**
   * Settles a delivery from the iframe's `inbox_delivery` tool call only when it matches the dispatched head.
   * Returns whether the report settled an active queue entry.
   */
  const report = (deliveryId: string, outcome: SendOutcome): boolean => {
    const head = queue[0]
    if (!head || head.deliveryId !== deliveryId || !head.wasDispatched) return false
    if (outcome.state === 'accepted') awaitingArrival = { deliveryId, since: now() }
    settle(deliveryId, outcome)
    return true
  }

  /** Whether any message is currently waiting in the queue. */
  const hasQueued = (): boolean => queue.length > 0

  /** Whether this delivery queue owns an active attempt for `deliveryId`. */
  const hasDelivery = (deliveryId: string): boolean =>
    waiters.has(deliveryId) || queue.some(e => e.deliveryId === deliveryId)

  /** Whether the turn of the last accepted message has yet to start, which holds back the next one. */
  const isAwaitingArrival = (): boolean => awaitingArrival !== null && now() - awaitingArrival.since < ARRIVAL_WAIT_MS

  const stop = (): void => {
    isStopped = true
    clearExpiry()
    clearDispatchTimeout()
    const pending = [...waiters.entries()]
    queue.length = 0
    waiters.clear()
    enqueueListeners.clear()
    awaitingArrival = null
    for (const [, waiter] of pending) {
      waiter.resolve(
        waiter.wasDispatched
          ? { state: 'unconfirmed', reason: LEFT_REASON }
          : { state: 'rejected', reason: LEFT_REASON },
      )
    }
  }

  return {
    deliver,
    onEnqueue,
    pendingFor,
    hasQueued,
    hasDelivery,
    isAwaitingArrival,
    noteSeen,
    expireIfClosed,
    report,
    onSaved,
    stop,
  }
}
