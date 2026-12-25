import type { Session } from '../../types'
import type { EndedPr } from '../domain/status-prs'
import { dismissal, prCloseOf } from './pr-views'

/**
 * The PRs the Status links to work that merged or closed, as the PR's view says, or once the view is gone, its
 * Dismiss. One the person dismissed while it was open, or the session no longer tracks, as after a switch to another
 * branch, has not ended.
 */
export function endedLinkedPrs(s: Pick<Session, 'ledger' | 'prViews' | 'lastActions'>): EndedPr[] {
  return Object.keys(s.ledger.overview?.prSubjects ?? {}).flatMap((ref): EndedPr[] => {
    const view = s.prViews.views[ref]
    if (view !== undefined)
      return view.state === 'OPEN'
        ? []
        : [{ ref, title: view.title, how: view.state === 'MERGED' ? 'merged' : 'closed' }]
    const mark = dismissal(s.lastActions, ref)
    if (mark === null) return []
    const { how } = prCloseOf(mark)

    return how === 'dismissed'
      ? []
      : [{ ref, title: mark.prTitle ?? null, how: how === 'update' ? 'merged' : 'closed' }]
  })
}
