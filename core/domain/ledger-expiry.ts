import type { Closed, Item } from '../../types'
import { closedRecord } from './ledger-close'

const MAX_OPEN = 20
const STALE_AFTER = 12

/** The outcome of an item that expired before its close said why. Saved ledgers still hold it. */
export const EXPIRED = 'expired, unanswered'
export const EXPIRED_STALE = `expired: no answer after ${STALE_AFTER} replies`
export const EXPIRED_FULL = 'expired: too many open items'

/** Why an expired item closed, as the agent reads it after "expired before the user answered". */
export function expiredReason(outcome: string): string {
  if (outcome === EXPIRED_STALE) return `: no answer after ${STALE_AFTER} replies`
  if (outcome === EXPIRED_FULL) return ': too many items were open'

  return ''
}

/**
 * The open items that stay at `turn`, and the closes of those that expire. An item the agent recorded stays open
 * until it is answered or closed. An item the inbox model added expires once it has waited more than STALE_AFTER
 * turns. While more than MAX_OPEN items are open, the oldest the inbox model added expire to make room, and items the
 * agent recorded never do.
 */
export function expireOpen(items: Item[], turn: number, now: number): { kept: Item[]; expired: Closed[] } {
  const isStale = (i: Item) => i.from !== 'record' && turn - i.turn > STALE_AFTER
  const fresh = items.filter(i => !isStale(i))
  const spare = fresh.length - MAX_OPEN
  const crowdedOut = new Set(fresh.filter(i => i.from !== 'record').slice(0, Math.max(0, spare)))
  const expired = items.flatMap(i =>
    isStale(i)
      ? [closedRecord(i, { outcome: EXPIRED_STALE, how: 'expired' }, now)]
      : crowdedOut.has(i)
        ? [closedRecord(i, { outcome: EXPIRED_FULL, how: 'expired' }, now)]
        : [],
  )

  return { kept: fresh.filter(i => !crowdedOut.has(i)), expired }
}
