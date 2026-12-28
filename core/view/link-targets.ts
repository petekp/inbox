import type { Session } from '../../types'
import { sessionPrs } from '../domain/pr-fetch'
import { parseRef } from '../domain/pr-refs'
import { endedLinkedPrs } from './pr-ended'
import { prMarkId, prSummary, prSyncOf, threadSentIn } from './pr-rows'
import { openPrViews, PR_CLOSED_LABEL, PR_MERGED_LABEL } from './pr-views'
import { reviewWaitOf } from './review-wait'
import type { SessionView } from './session-view'
import type { LinkTargets } from './status-links'

type LinkedTabs = Pick<SessionView, 'findings' | 'lastActions' | 'sync' | 'turns'> & {
  prs: Pick<SessionView['prs'], 'drawn'>
}

/** The rows of session `s` on its PRs and Finds tabs that its Status can name. */
export function linkTargetsOf(
  s: Session,
  { prs, findings, lastActions, sync, turns }: LinkedTabs,
  now: number,
): LinkTargets {
  const { tracked, repo } = sessionPrs(s)
  const isSent = threadSentIn(lastActions)

  return {
    prs: openPrViews(prs.drawn)
      .filter(pr => pr.state === 'OPEN')
      .map(pr => ({
        id: prMarkId(pr.ref),
        ref: pr.ref,
        number: pr.number,
        title: pr.title,
        isDraft: pr.isDraft,
        summary: prSummary(pr, prSyncOf(sync, pr.ref), isSent),
        review: reviewWaitOf(pr, { last: lastActions[prMarkId(pr.ref)], turns, isSent, now }),
        isOnTab: true,
      })),
    endedPrs: endedLinkedPrs(s).map(pr => ({
      id: prMarkId(pr.ref),
      ref: pr.ref,
      number: Number(parseRef(pr.ref).number),
      title: pr.title ?? '',
      isDraft: false,
      summary: pr.how === 'merged' ? PR_MERGED_LABEL : PR_CLOSED_LABEL,
      review: null,
      isOnTab: prs.drawn.some(d => d.pr.ref === pr.ref),
    })),
    knownPrs: [...new Set(tracked.map(pr => pr.ref))],
    findings: findings.rows.flatMap(r => (r.finding && r.state.is !== 'settled' ? [r.finding] : [])),
    repo,
  }
}
