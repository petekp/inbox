import type { Item, Session } from '../../types'
import type { SessionKey, SummaryAsk } from './session-tree'
import { isChildRunning } from './status-children'

export type AskUrgencyTier = 1 | 2 | 3

/** Tier 1 = stops/permissions/dialogs; Tier 3 = design choices & desktop-only tasks; Tier 2 = quick asks & tasks. */
export function askUrgencyTier(ask: SummaryAsk): AskUrgencyTier {
  if (ask.kind === 'stop' || ask.kind === 'permission' || ask.kind === 'dialog') return 1
  if (ask.isDesignChoice || ask.desktopOnly) return 3
  return 2
}

/** Whether the agent said that it can do no more work until the person answers. */
export const saysItStops = ({ kind, stopsWork }: Pick<Item, 'kind' | 'stopsWork'>): boolean =>
  kind === 'question' && stopsWork === true

/** The questions of one session that stop its agent first. The others compare as equal. */
export const compareSaysItStops = (a: Item, b: Item): number => Number(saysItStops(b)) - Number(saysItStops(a))

/** The drawn `rows` of each thing that waits on the person, those that stop an agent first and the others as they come. */
export const stoppingFirst = <T>(waits: readonly { stops: boolean; rows: readonly T[] }[]): T[] =>
  [...waits].sort((a, b) => Number(b.stops) - Number(a.stops)).flatMap(w => w.rows)

/**
 * Whether the agent of `s` does nothing now: no turn runs, its last turn left no work running, and no helper inside
 * the session works. A delegate has a session of its own, so its work does not count.
 */
function isAgentStill({ presence, ledger }: Session, now: number): boolean {
  const isWorkLeft = presence.workLeftIn === presence.turnsStarted
  const isHelperRunning = ledger.overview?.children.some(c => c.kind !== 'delegate' && isChildRunning(c, now)) === true

  return !presence.isTurnRunning && !isWorkLeft && !isHelperRunning
}

/** Whether the agent of `s` has stopped until the person answers `item`: it said so, and nothing of it runs. */
export const stopsAgent = (item: Item, s: Session, now: number): boolean => saysItStops(item) && isAgentStill(s, now)

/** Where an ask comes among those of several sessions, the lowest first. */
export function askNeedRank(ask: SummaryAsk): number {
  const tier = askUrgencyTier(ask)
  if (tier === 1) return 0

  return ask.stopsAgent === true ? 1 : tier
}

/** Deterministic comparator for asks in `desktop` or `mobile` triage order. */
export function compareSummaryAsks(
  a: { sessionKey: SessionKey; ask: SummaryAsk },
  b: { sessionKey: SessionKey; ask: SummaryAsk },
  mode: 'desktop' | 'mobile',
): number {
  if (mode === 'mobile') {
    const needDiff = askNeedRank(a.ask) - askNeedRank(b.ask)
    if (needDiff !== 0) return needDiff
  }
  if (a.ask.at !== b.ask.at) return a.ask.at - b.ask.at
  return a.sessionKey.localeCompare(b.sessionKey) || a.ask.id.localeCompare(b.ask.id)
}
