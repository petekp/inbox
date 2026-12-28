import type { Session } from '../../types'
import { sessionPrs } from '../domain/pr-fetch'
import { parseRef } from '../domain/pr-refs'
import { endedLinkedPrs } from './pr-ended'
import { prMarkId, prSummary, prSyncOf, threadSentIn } from './pr-rows'
import { openPrViews, PR_CLOSED_LABEL, PR_MERGED_LABEL } from './pr-views'
import type { SessionView } from './session-view'
import type { LinkTargets } from './status-links'

type LinkedTabs = Pick<SessionView, 'findings' | 'lastActions' | 'sync'> & { prs: Pick<SessionView['prs'], 'drawn'> }

/** The rows of session `s` on its PRs and Finds tabs that its Status can name. */
export function linkTargetsOf(s: Session, { prs, findings, lastActions, sync }: LinkedTabs): LinkTargets {
  const { tracked, repo } = sessionPrs(s)

  return {
    prs: openPrViews(prs.drawn)
      .filter(pr => pr.state === 'OPEN')
      .map(pr => ({
        id: prMarkId(pr.ref),
        ref: pr.ref,
        number: pr.number,
        title: pr.title,
        isDraft: pr.isDraft,
        summary: prSummary(pr, prSyncOf(sync, pr.ref), threadSentIn(lastActions)),
        isOnTab: true,
      })),
    endedPrs: endedLinkedPrs(s).map(pr => ({
      id: prMarkId(pr.ref),
      ref: pr.ref,
      number: Number(parseRef(pr.ref).number),
      title: pr.title ?? '',
      isDraft: false,
      summary: pr.how === 'merged' ? PR_MERGED_LABEL : PR_CLOSED_LABEL,
      isOnTab: prs.drawn.some(d => d.pr.ref === pr.ref),
    })),
    knownPrs: [...new Set(tracked.map(pr => pr.ref))],
    findings: findings.rows.flatMap(r => (r.finding && r.state.is !== 'settled' ? [r.finding] : [])),
    repo,
  }
}
