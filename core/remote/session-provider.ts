import { withRemoteExpiry, type Precondition } from '../domain/preconditions'
import type { RowPress } from '../domain/presses'
import type { SessionKey, SessionSummary } from '../domain/session-tree'
import type { PrPress } from '../view/pr-press'
import type { DegradedSource } from '../view/scoped-view'
import type { Session } from '../../types'

/**
 * Tri-state outcome of submitting a press to a `SessionProvider`:
 * - `taken`: the owning host or queue accepted the press.
 * - `not-taken`: refused locally or remotely (changed row, expired press, missing session).
 * - `unknown`: transport timed out or disconnected mid-flight; press may still have landed.
 */
export type PressOutcome =
  | { is: 'taken'; pressId: string }
  | { is: 'not-taken'; reason: string }
  | { is: 'unknown'; pressId: string; reason: string }

export type ProviderList = {
  summaries: SessionSummary[]
  degraded: DegradedSource[]
}

/**
 * Transport-agnostic source of Inbox sessions (`local`, `herdr`, `companion`, `remote`).
 * Core Inbox programs against this seam so multi-session features never depend on one host's IPC.
 */
export interface SessionProvider {
  readonly id: string
  list(): Promise<ProviderList>
  view(sessionKey: SessionKey): Promise<Session | null>
  apply(
    sessionKey: SessionKey,
    press: RowPress | PrPress,
    preconditions: readonly Precondition[],
    now: number,
  ): Promise<PressOutcome>
  focus?(sessionKey: SessionKey): Promise<boolean>
}

function richnessScore(s: SessionSummary): number {
  let score = 0
  if (s.state !== 'unreachable' && s.state !== 'ended') score += 100
  if (s.asks.length > 0 || s.findings.length > 0 || s.prs.length > 0) score += 20
  if (s.goal !== null || s.head !== null) score += 10
  score += Math.min(s.capabilities.remoteActions.length, 20)
  return score
}

function mergeSummary(prev: SessionSummary, next: SessionSummary): SessionSummary {
  const preferNext =
    richnessScore(next) > richnessScore(prev) ||
    (richnessScore(next) === richnessScore(prev) && next.writtenAt >= prev.writtenAt)
  const winner = preferNext ? next : prev
  const fallback = preferNext ? prev : next

  return {
    ...winner,
    explicitParentKey: winner.explicitParentKey ?? fallback.explicitParentKey,
    nativeParentKey: winner.nativeParentKey ?? fallback.nativeParentKey,
    role: winner.role !== 'standalone' ? winner.role : fallback.role,
    project: winner.project ?? fallback.project,
    goal: winner.goal ?? fallback.goal,
    head: winner.head ?? fallback.head,
    capabilities: {
      canFocus: winner.capabilities.canFocus || fallback.capabilities.canFocus,
      remoteActions:
        winner.capabilities.remoteActions.length >= fallback.capabilities.remoteActions.length
          ? winner.capabilities.remoteActions
          : fallback.capabilities.remoteActions,
    },
  }
}

/**
 * Combines multiple `SessionProvider`s behind a single unified `SessionProvider`:
 * - Merges `list()` concurrently while isolating provider errors into `degraded`.
 * - Deduplicates sessions shared across providers by `(host, sessionId)` while preserving topology fields.
 * - Routes `view()`, `apply()`, and `focus()` to the owning provider and attaches 2-min remote expiry when crossing hosts.
 */
export function federateProviders(providers: readonly SessionProvider[]): SessionProvider {
  const owners = new Map<SessionKey, SessionProvider>()

  return {
    id: 'federated',

    async list(): Promise<ProviderList> {
      const settled = await Promise.allSettled(providers.map(async p => ({ provider: p, result: await p.list() })))
      const byCanonicalId = new Map<string, { summary: SessionSummary; provider: SessionProvider }>()
      const degraded: DegradedSource[] = []

      for (let i = 0; i < settled.length; i++) {
        const res = settled[i]!
        const provider = providers[i]!
        if (res.status === 'rejected') {
          degraded.push({
            provider: provider.id,
            host: provider.id,
            why: res.reason instanceof Error ? res.reason.message : String(res.reason),
            since: 0,
            affectedSessionKeys: [],
          })
          continue
        }
        for (const d of res.value.result.degraded) degraded.push(d)
        for (const summary of res.value.result.summaries) {
          const canonical = `${summary.host}\0${summary.sessionId}`
          const existing = byCanonicalId.get(canonical)
          if (!existing) {
            byCanonicalId.set(canonical, { summary, provider })
            continue
          }
          const merged = mergeSummary(existing.summary, summary)
          const owner = merged.provider === provider.id ? provider : existing.provider
          byCanonicalId.set(canonical, { summary: merged, provider: owner })
        }
      }

      owners.clear()
      const summaries: SessionSummary[] = []
      for (const { summary, provider } of byCanonicalId.values()) {
        owners.set(summary.sessionKey, provider)
        summaries.push(summary)
      }

      return { summaries, degraded }
    },

    async view(sessionKey: SessionKey): Promise<Session | null> {
      const owner = owners.get(sessionKey)
      if (owner) return owner.view(sessionKey)
      for (const p of providers) {
        const found = await p.view(sessionKey).catch(() => null)
        if (found) return found
      }
      return null
    },

    async apply(
      sessionKey: SessionKey,
      press: RowPress | PrPress,
      preconditions: readonly Precondition[],
      now: number,
    ): Promise<PressOutcome> {
      const owner = owners.get(sessionKey)
      if (!owner) return { is: 'not-taken', reason: 'Session provider is no longer available.' }
      return owner.apply(sessionKey, press, withRemoteExpiry(preconditions, now), now)
    },

    async focus(sessionKey: SessionKey): Promise<boolean> {
      const owner = owners.get(sessionKey)
      if (!owner?.focus) return false
      return owner.focus(sessionKey)
    },
  }
}
