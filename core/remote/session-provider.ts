import { withRemoteExpiry, type Precondition } from '../domain/preconditions'
import type { RowPress } from '../domain/presses'
import type { SessionKey, SessionSummary } from '../domain/session-tree'
import type { PrPress } from '../view/pr-press'
import type { DegradedSource } from '../view/degraded'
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

function isThinStub(s: SessionSummary): boolean {
  return (
    s.state !== 'ended' &&
    s.goal === null &&
    s.head === null &&
    s.asks.length === 0 &&
    s.findings.length === 0 &&
    s.prs.length === 0 &&
    s.delegates.length === 0 &&
    s.capabilities.remoteActions.length === 0
  )
}

function richnessScore(s: SessionSummary): number {
  let score = 0
  if (s.state !== 'unreachable' && !isThinStub(s)) score += 100
  if (s.goal !== null || s.head !== null || s.asks.length > 0 || s.findings.length > 0 || s.prs.length > 0) score += 20
  score += Math.min(s.capabilities.remoteActions.length, 20)
  return score
}

function preferSummary(prev: SessionSummary, next: SessionSummary): boolean {
  const prevReachable = prev.state !== 'unreachable'
  const nextReachable = next.state !== 'unreachable'
  if (nextReachable !== prevReachable) return nextReachable

  const prevFull = !isThinStub(prev)
  const nextFull = !isThinStub(next)
  if (nextFull !== prevFull) return nextFull

  if (next.writtenAt !== prev.writtenAt) return next.writtenAt > prev.writtenAt
  return richnessScore(next) >= richnessScore(prev)
}

function mergeSummary(prev: SessionSummary, next: SessionSummary): { summary: SessionSummary; chose: 'prev' | 'next' } {
  const preferNext = preferSummary(prev, next)
  const winner = preferNext ? next : prev
  const fallback = preferNext ? prev : next
  const newer = fallback.writtenAt > winner.writtenAt ? fallback : winner

  return {
    chose: preferNext ? 'next' : 'prev',
    summary: {
      ...winner,
      explicitParentKey: winner.explicitParentKey ?? fallback.explicitParentKey,
      nativeParentKey: winner.nativeParentKey ?? fallback.nativeParentKey,
      role: winner.role !== 'standalone' ? winner.role : fallback.role,
      hasCoordinatorLabel: newer.hasCoordinatorLabel,
      helperRef: newer.helperRef,
      project: winner.project ?? fallback.project,
      goal: winner.goal ?? fallback.goal,
      head: winner.head ?? fallback.head,
      capabilities: {
        canFocus: winner.capabilities.canFocus || fallback.capabilities.canFocus,
        remoteActions: winner.capabilities.remoteActions,
      },
    },
  }
}

/**
 * Combines multiple `SessionProvider`s behind a single unified `SessionProvider`:
 * - Merges `list()` concurrently while isolating provider errors into `degraded`.
 * - Deduplicates sessions shared across providers by `(host, sessionId)` while remapping parent/focus routes.
 * - Routes `view()`, `apply()`, and `focus()` to the owning provider and attaches 2-min remote expiry when crossing hosts.
 */
export function federateProviders(providers: readonly SessionProvider[]): SessionProvider {
  let owners = new Map<SessionKey, SessionProvider>()
  let focusOwners = new Map<SessionKey, { provider: SessionProvider; key: SessionKey }>()

  return {
    id: 'federated',

    async list(): Promise<ProviderList> {
      const settled = await Promise.allSettled(providers.map(async p => ({ provider: p, result: await p.list() })))
      const byCanonicalId = new Map<
        string,
        {
          summary: SessionSummary
          provider: SessionProvider
          focusOwner: { provider: SessionProvider; key: SessionKey } | null
          droppedKeys: SessionKey[]
        }
      >()
      const degraded: DegradedSource[] = []

      for (let i = 0; i < settled.length; i++) {
        const res = settled[i]!
        const provider = providers[i]!
        if (res.status === 'rejected') {
          degraded.push({
            provider: provider.id,
            host: provider.id,
            cause: 'unreachable',
            why: res.reason instanceof Error ? res.reason.message : String(res.reason),
            since: 0,
            affectedSessionKeys: [],
          })
          continue
        }
        for (const d of res.value.result.degraded) degraded.push(d)
        for (const summary of res.value.result.summaries) {
          const canonical = `${summary.host}\0${summary.sessionId}`
          const candidateFocus =
            summary.capabilities.canFocus && provider.focus ? { provider, key: summary.sessionKey } : null
          const existing = byCanonicalId.get(canonical)
          if (!existing) {
            byCanonicalId.set(canonical, {
              summary,
              provider,
              focusOwner: candidateFocus,
              droppedKeys: [],
            })
            continue
          }
          const { summary: merged, chose } = mergeSummary(existing.summary, summary)
          const owner = chose === 'next' ? provider : existing.provider
          const losingKey = chose === 'next' ? existing.summary.sessionKey : summary.sessionKey
          if (losingKey !== merged.sessionKey) existing.droppedKeys.push(losingKey)
          const focusOwner =
            chose === 'next' ? (candidateFocus ?? existing.focusOwner) : (existing.focusOwner ?? candidateFocus)
          byCanonicalId.set(canonical, {
            summary: merged,
            provider: owner,
            focusOwner,
            droppedKeys: existing.droppedKeys,
          })
        }
      }

      const remapped = new Map<SessionKey, SessionKey>()
      for (const entry of byCanonicalId.values()) {
        for (const dropped of entry.droppedKeys) remapped.set(dropped, entry.summary.sessionKey)
      }
      const remapKey = (k: SessionKey | null): SessionKey | null => (k === null ? null : (remapped.get(k) ?? k))

      const nextOwners = new Map<SessionKey, SessionProvider>()
      const nextFocusOwners = new Map<SessionKey, { provider: SessionProvider; key: SessionKey }>()
      const summaries: SessionSummary[] = []
      for (const entry of byCanonicalId.values()) {
        const normalized: SessionSummary = {
          ...entry.summary,
          explicitParentKey: remapKey(entry.summary.explicitParentKey),
          nativeParentKey: remapKey(entry.summary.nativeParentKey),
        }
        nextOwners.set(normalized.sessionKey, entry.provider)
        if (entry.focusOwner) nextFocusOwners.set(normalized.sessionKey, entry.focusOwner)
        summaries.push(normalized)
      }
      owners = nextOwners
      focusOwners = nextFocusOwners

      const normalizedDegraded = degraded.map(d => ({
        ...d,
        affectedSessionKeys: d.affectedSessionKeys.map(k => remapped.get(k) ?? k),
      }))

      return { summaries, degraded: normalizedDegraded }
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
      const target = focusOwners.get(sessionKey)
      if (target?.provider.focus) return target.provider.focus(target.key)
      const owner = owners.get(sessionKey)
      if (!owner?.focus) return false
      return owner.focus(sessionKey)
    },
  }
}
