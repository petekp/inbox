import type { PrFetchFailure, PrViews, Session } from '../../types'
import { withReadySince } from '../domain/pr-ask'
import { withBranchPrRepo } from '../domain/session-repos'
import { withOrderStatuses } from '../view/pr-order'
import { withFinishedPrsSettled } from '../view/pr-tab'

/** Unlinks each ref of `noPrs`, and takes it out of the agent's order: one GitHub says is no PR, as a reply's "PR #12" for an issue's number is, or one the inbox does not read. */
export function withoutNoPrs<S extends Session>(s: S, noPrs: string[]): S {
  const { prs, prOrder } = s.ledger
  const isPr = (ref: string) => !noPrs.includes(ref)
  if ([...prs, ...(prOrder?.refs ?? [])].every(isPr)) return s
  const ranked = prOrder?.refs.filter(isPr) ?? []

  return {
    ...s,
    ledger: {
      ...s.ledger,
      prs: prs.filter(isPr),
      prOrder: prOrder && ranked.length > 0 ? { ...prOrder, refs: ranked } : null,
    },
  }
}

/**
 * Merges fetched PRs into the session, and records the status of each ranked PR the order has none for. The write that
 * saves it drops, through `pruned`, each view no look draws. `isGhSignedOut` is null when no gh run answered, and the
 * saved one stands, and so with `glab.isSignedOut` for glab. With no `glab`, the saved glab state stands. `isFetching`
 * stays as the mod set it, since the mod clears it only once it has noted when the fetch ended, and its poll counts from
 * then.
 */
export function withFetchedPrs<S extends Session>(
  s: S,
  fetched: PrViews['views'],
  branchRef: string | null,
  isGhSignedOut: boolean | null,
  now: number,
  failure: PrFetchFailure | null = null,
  unread: Record<string, string> = {},
  glab: { isSignedOut: boolean | null; isMissing: boolean } | null = null,
): S {
  const isSignedOut = isGhSignedOut ?? s.prViews.isGhSignedOut === true
  const isGlabSignedOut = glab?.isSignedOut ?? s.prViews.isGlabSignedOut === true
  const isGlabMissing = glab ? glab.isMissing : s.prViews.isGlabMissing === true
  const read = Object.entries(fetched).map(([ref, pr]) => [ref, withReadySince(pr, s.prViews.views[ref], now)] as const)
  const views = { ...s.prViews.views, ...Object.fromEntries(read) }
  const { ledger, lastActions } = withFinishedPrsSettled(s, fetched, branchRef, {
    now,
    turnsStarted: s.presence.turnsStarted,
  })
  const stillUnread = Object.fromEntries(Object.entries(unread).filter(([ref]) => !(ref in views)))

  return {
    ...s,
    lastActions,
    ledger: withBranchPrRepo(withOrderStatuses(ledger, views), s.place, branchRef),
    prViews: {
      views,
      branchRef,
      isFetching: s.prViews.isFetching,
      ...(isSignedOut ? { isGhSignedOut: true } : {}),
      ...(isGlabSignedOut ? { isGlabSignedOut: true } : {}),
      ...(isGlabMissing ? { isGlabMissing: true } : {}),
      ...(failure ? { failure } : {}),
      ...(Object.keys(stillUnread).length > 0 ? { unread: stillUnread } : {}),
    },
  }
}
