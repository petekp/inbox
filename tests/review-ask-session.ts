import type { Session } from '../types'
import { linkRowId } from '../core/view/status-links'
import { prMarkId } from '../core/view/pr-rows'
import { REVIEW_WAIT_MS } from '../core/view/review-wait'
import { BLOCKED_PR, FIX_REF } from './session-helpers'
import { statusOf } from './steps-helpers'

export const REVIEW_STEP = 'm1'

export const REVIEW_LINE = linkRowId(REVIEW_STEP, prMarkId(FIX_REF))

export function withLateReview<S extends Session>(s: S, now: number): S {
  const pr = {
    ...BLOCKED_PR,
    mergeable: 'MERGEABLE',
    reviewDecision: 'REVIEW_REQUIRED',
    checks: [],
    reviewRequestedAt: now - REVIEW_WAIT_MS,
    fetchedAt: now,
  }
  const overview = {
    ...statusOf([['Merge the fix', 'waits-on-other']], now - REVIEW_WAIT_MS),
    prSubjects: { [FIX_REF]: [REVIEW_STEP] },
  }

  return {
    ...s,
    ledger: { ...s.ledger, items: [], overview, prs: [] },
    lastActions: {},
    prViews: { ...s.prViews, branchRef: FIX_REF, views: { [FIX_REF]: pr } },
    presence: { ...s.presence, isTurnRunning: false, back: null },
  }
}
