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

/**
 * The drawn `rows` of something that waits on the person. It `holds` a session up until they act, as an open dialog
 * does, `stops` an agent as a question can, or does neither.
 */
type Wait<T> = { holds: boolean; stops: boolean; rows: readonly T[] }

const waitRank = ({ holds, stops }: Wait<unknown>): number => (holds ? 0 : stops ? 1 : 2)

/**
 * The rows of `waits`: what holds a session up, then what stops an agent, then the others. They stay as they come
 * unless `hasStopping`, which a page that keeps its order gives as it was when the person came.
 */
export function stoppingFirst<T>(waits: readonly Wait<T>[], hasStopping = waits.some(w => w.stops)): T[] {
  const inOrder = hasStopping ? [...waits].sort((a, b) => waitRank(a) - waitRank(b)) : waits

  return inOrder.flatMap(w => w.rows)
}

/**
 * Whether the agent of `s` does nothing now: no turn runs, its last turn left no work running, and no helper inside
 * the session works. A delegate has a session of its own, so its work does not count.
 */
export function isAgentStill({ presence, ledger }: Session, now: number): boolean {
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
