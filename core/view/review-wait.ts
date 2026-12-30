import type { LastAction, PrView, Turns } from '../../types'
import { reviewAskedAt } from '../domain/last-actions'
import { waitsForApproval } from '../domain/prs'
import type { IsThreadSent } from '../domain/prs'
import { feedbackOf, feedbackText, isFailure } from './feedback'
import type { Feedback } from './feedback'
import { PR_READ_FIRST_LABELS, pressOutLabel } from './pr-press'
import { prMarkId } from './pr-rows'
import type { StatusKey } from './status-keys'
import type { StatusStall } from './status-page'
import { DOT } from './rows'

/** How long a review request waits before the person can ask again. */
export const REVIEW_WAIT_MS = 24 * 60 * 60_000

export const REVIEWER_TEXT = 'Waiting on a reviewer'
const HOUR_MS = 60 * 60_000

/** Where an open PR that waits for a review stands: its words, and Ask again once that is due, else null. */
type ReviewWait = { state: StatusStall; askAgain: StatusKey | null }

/** What a PR's wait is read from: its row's last press, the turns that say whether that press is answered, and the time. */
type WaitContext = { last: LastAction | undefined; turns: Turns; isSent: IsThreadSent; now: number }

function askAgain(ref: string): StatusKey {
  const label = PR_READ_FIRST_LABELS['pr-ask-review']

  return {
    press: { action: 'pr-ask-review', ref },
    label,
    outLabel: pressOutLabel('pr-ask-review', label),
    hotkey: 'a',
    kind: 'handoff',
    emphasis: 'normal',
  }
}

/** When the wait for a review last started over: the newest request, or the person's later press. */
const waitsSince = (requestedAt: number, askedAt: number | null) => Math.max(requestedAt, askedAt ?? requestedAt)

/** Whether the person can ask again for the review `pr` waits for: they opened the PR, and its wait is long enough. */
export function canAskReview(pr: PrView, { last, isSent, now }: Omit<WaitContext, 'turns'>): boolean {
  const requestedAt = pr.reviewRequestedAt
  if (requestedAt === undefined || pr.isYours !== true || !waitsForApproval(pr, isSent)) return false

  return now - waitsSince(requestedAt, reviewAskedAt(last)) >= REVIEW_WAIT_MS
}

/** What the row's last press says about asking again, and null for any other press. */
function askFeedback(pr: PrView, { last, turns, now }: WaitContext): Feedback | null {
  if (last === undefined) return null
  const isReadShown = last.result?.action === 'pr-ask-review' && last.result.state !== 'done'
  if (!isReadShown && last.action !== 'pr-ask-review') return null
  const isReadSince = last.result?.state === 'failed' && (pr.fetchedAt ?? 0) > last.result.at
  const shown = isReadShown && !isReadSince ? last : { ...last, result: undefined }

  return feedbackOf(prMarkId(pr.ref), shown, undefined, turns, now)
}

/** "Waiting on a reviewer · 2d": hours in the first day, then days, and no age in the first hour. */
function waitingText(since: number, now: number): string {
  const waited = now - since
  const days = Math.floor(waited / REVIEW_WAIT_MS)
  const hours = Math.floor(waited / HOUR_MS)
  const age = days > 0 ? `${days}d` : hours > 0 ? `${hours}h` : null

  return [REVIEWER_TEXT, ...(age === null ? [] : [age])].join(DOT)
}

/**
 * What an open PR that waits for a review reads, or null for a PR that waits on something else, or whose view tells no
 * request time. Only a PR the person opened offers Ask again.
 */
export function reviewWaitOf(pr: PrView, on: WaitContext): ReviewWait | null {
  const requestedAt = pr.reviewRequestedAt
  if (requestedAt === undefined || !waitsForApproval(pr, on.isSent)) return null
  const muted = (text: string): ReviewWait => ({ state: { text, tone: 'muted' }, askAgain: null })
  const feedback = askFeedback(pr, on)
  const askedAt = reviewAskedAt(on.last)
  const isAskedSinceRequest = askedAt !== null && askedAt >= requestedAt
  const isDue = on.now - waitsSince(requestedAt, askedAt) >= REVIEW_WAIT_MS
  const isUnderWay =
    feedback !== null && feedback.is !== 'done' && feedback.is !== 'unconfirmed' && !isFailure(feedback)
  const waiting = muted(waitingText(requestedAt, on.now))
  if (isUnderWay) {
    const key = askAgain(pr.ref)
    return { ...waiting, askAgain: { ...key, label: pressOutLabel('pr-ask-review', key.label, feedback), isOut: true } }
  }
  if (!isDue) {
    if (!isAskedSinceRequest) return waiting
    const isUnconfirmed = feedback?.is === 'unconfirmed'

    return muted(isUnconfirmed ? feedbackText(feedback, 'desktop') : '✓ Told the agent to ask again')
  }
  const key = canAskReview(pr, on) ? askAgain(pr.ref) : null
  if (key !== null && feedback !== null && isFailure(feedback))
    return { state: { text: feedbackText(feedback, 'desktop'), tone: 'error' }, askAgain: key }

  return { ...waiting, askAgain: key }
}

/** When `reviewWaitOf` next changes on the clock alone, after `now`. Null for a PR with no open request. */
export function reviewWaitChangeAt(pr: PrView, last: LastAction | undefined, now: number): number | null {
  const requestedAt = pr.reviewRequestedAt
  if (requestedAt === undefined) return null
  const askedAt = reviewAskedAt(last)
  const step = now - requestedAt < REVIEW_WAIT_MS ? HOUR_MS : REVIEW_WAIT_MS
  const nextAgeAt = requestedAt + (Math.floor((now - requestedAt) / step) + 1) * step
  const dueAt = askedAt === null ? null : askedAt + REVIEW_WAIT_MS

  return dueAt !== null && dueAt > now ? Math.min(nextAgeAt, dueAt) : nextAgeAt
}
