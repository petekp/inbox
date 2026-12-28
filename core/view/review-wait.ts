import type { LastAction, PrView, Turns } from '../../types'
import { reviewAskedAt } from '../domain/last-actions'
import { waitsForApproval } from '../domain/prs'
import type { IsThreadSent } from '../domain/prs'
import { feedbackOf, feedbackText, isFailure } from './feedback'
import type { Feedback } from './feedback'
import { PR_READ_FIRST_LABELS } from './pr-press'
import { prMarkId } from './pr-rows'
import type { StatusKey } from './status-keys'
import type { StatusStall } from './status-page'

/** How long a review request waits before the person can ask again. */
export const REVIEW_WAIT_MS = 24 * 60 * 60_000

const WAITING_TEXT = 'Waiting for a reviewer'

/** Where an open PR that waits for a review stands: its words, and Ask again once that is due, else null. */
export type ReviewWait = { state: StatusStall; askAgain: StatusKey | null }

/** What a PR's wait is read from: its row's last press, the turns that say whether that press is answered, and the time. */
type WaitContext = { last: LastAction | undefined; turns: Turns; isSent: IsThreadSent; now: number }

const askAgain = (ref: string): StatusKey => ({
  press: { action: 'pr-ask-review', ref },
  label: PR_READ_FIRST_LABELS['pr-ask-review'],
  hotkey: 'a',
  kind: 'handoff',
  emphasis: 'normal',
})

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

function daysText(since: number, now: number): string {
  const days = Math.floor((now - since) / REVIEW_WAIT_MS)

  return `No review for ${days} ${days === 1 ? 'day' : 'days'}`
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
  if (isUnderWay) return muted(feedbackText(feedback, 'desktop'))
  if (!isDue) {
    if (!isAskedSinceRequest) return muted(WAITING_TEXT)
    const isUnconfirmed = feedback?.is === 'unconfirmed'

    return muted(isUnconfirmed ? feedbackText(feedback, 'desktop') : '✓ Told the agent to ask again')
  }
  const key = canAskReview(pr, on) ? askAgain(pr.ref) : null
  if (key !== null && feedback !== null && isFailure(feedback))
    return { state: { text: feedbackText(feedback, 'desktop'), tone: 'error' }, askAgain: key }

  return { state: { text: daysText(requestedAt, on.now), tone: 'muted' }, askAgain: key }
}

/** When `reviewWaitOf` next changes on the clock alone, after `now`. Null for a PR with no open request. */
export function reviewWaitChangeAt(pr: PrView, last: LastAction | undefined, now: number): number | null {
  const requestedAt = pr.reviewRequestedAt
  if (requestedAt === undefined) return null
  const askedAt = reviewAskedAt(last)
  const nextDayAt = requestedAt + (Math.floor((now - requestedAt) / REVIEW_WAIT_MS) + 1) * REVIEW_WAIT_MS
  const dueAt = askedAt === null ? null : askedAt + REVIEW_WAIT_MS

  return dueAt !== null && dueAt > now ? Math.min(nextDayAt, dueAt) : nextDayAt
}
