import type { Closed, Finding, Item, Ledger } from '../../types'
import { closedRecord } from './ledger-close'

const MAX_OPEN = 20
const MAX_FINDINGS = 30
const STALE_AFTER = 12
/**
 * How many of the person's turns an item waits before MAX_OPEN can close it. The first message after a night away, and
 * messages sent while an update runs, pass over items the person has not seen, so a few turns are not enough.
 */
const CROWDED_AFTER = STALE_AFTER / 2

/** The outcome of an item that expired before its close said why. Saved ledgers still hold it. */
export const EXPIRED = 'expired, unanswered'
const EXPIRED_STALE = `expired: no answer after ${STALE_AFTER} replies`
const EXPIRED_FULL = 'expired: too many open items'

/** Why an expired item closed, as the agent reads it after "expired before the user answered". */
export function expiredReason(outcome: string): string {
  if (outcome === EXPIRED_STALE) return `: no answer after ${STALE_AFTER} replies`
  if (outcome === EXPIRED_FULL) return ': too many items were open'

  return ''
}

/** Twice what an item waits, since an update can apply after the person has started later turns. */
export const KEPT_PERSON_TURNS = 2 * (STALE_AFTER + 1)

/** `ledger` with `turn`, its current one by default, marked as one the person started. */
export function withPersonTurn(ledger: Ledger, turn = ledger.turn): Ledger {
  const earlier = ledger.personTurns.filter(t => t !== turn)
  const personTurns = [...earlier, turn].toSorted((a, b) => a - b).slice(-KEPT_PERSON_TURNS)

  return { ...ledger, personTurns }
}

const isAdded = (i: Item) => i.from !== 'record'

/**
 * The open items that stay at `turn`, and the closes of those that expire. An item the agent recorded stays open
 * until it is answered or closed, and does not count toward MAX_OPEN. An item the inbox model added expires once it
 * has waited more than STALE_AFTER of `personTurns`, the turns the person started, so it stays while they are away.
 * While more than MAX_OPEN of those are open, the oldest that have waited more than CROWDED_AFTER of those turns expire,
 * so more than MAX_OPEN stay open until the person has passed over them.
 */
export function expireOpen(
  items: Item[],
  { turn, personTurns }: Pick<Ledger, 'turn' | 'personTurns'>,
  now: number,
): { kept: Item[]; expired: Closed[] } {
  const personTurnsSince = (i: Item) => personTurns.filter(t => t > i.turn && t <= turn).length
  const isStale = (i: Item) => isAdded(i) && personTurnsSince(i) > STALE_AFTER
  const fresh = items.filter(i => !isStale(i))
  const added = fresh.filter(isAdded)
  const passedOver = added.filter(i => personTurnsSince(i) > CROWDED_AFTER)
  const crowdedOut = new Set(passedOver.slice(0, Math.max(0, added.length - MAX_OPEN)))
  const expired = items.flatMap(i =>
    isStale(i)
      ? [closedRecord(i, { outcome: EXPIRED_STALE, how: 'expired' }, now)]
      : crowdedOut.has(i)
        ? [closedRecord(i, { outcome: EXPIRED_FULL, how: 'expired' }, now)]
        : [],
  )

  return { kept: fresh.filter(i => !crowdedOut.has(i)), expired }
}

/** How many open items the agent recorded, when that is more than MAX_OPEN. Otherwise null. */
export function recordedPastCap(items: Item[]): number | null {
  const count = items.filter(i => i.from === 'record').length

  return count > MAX_OPEN ? count : null
}

/** How many findings are open, when that is more than MAX_FINDINGS. Otherwise null. The agent records every finding, so none expires. */
export function findingsPastCap(findings: Finding[]): number | null {
  return findings.length > MAX_FINDINGS ? findings.length : null
}
