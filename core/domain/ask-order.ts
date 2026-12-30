import type { SessionKey, SummaryAsk } from './session-tree'

export type AskUrgencyTier = 1 | 2 | 3

/** Tier 1 = stops/permissions/dialogs; Tier 3 = design choices & desktop-only tasks; Tier 2 = quick asks & tasks. */
export function askUrgencyTier(ask: SummaryAsk): AskUrgencyTier {
  if (ask.kind === 'stop' || ask.kind === 'permission' || ask.kind === 'dialog') return 1
  if (ask.isDesignChoice || ask.desktopOnly) return 3
  return 2
}

/** Deterministic comparator for asks in `desktop` or `mobile` triage order. */
export function compareSummaryAsks(
  a: { sessionKey: SessionKey; ask: SummaryAsk },
  b: { sessionKey: SessionKey; ask: SummaryAsk },
  mode: 'desktop' | 'mobile',
): number {
  if (mode === 'mobile') {
    const tierDiff = askUrgencyTier(a.ask) - askUrgencyTier(b.ask)
    if (tierDiff !== 0) return tierDiff
  }
  if (a.ask.at !== b.ask.at) return a.ask.at - b.ask.at
  return a.sessionKey.localeCompare(b.sessionKey) || a.ask.id.localeCompare(b.ask.id)
}
