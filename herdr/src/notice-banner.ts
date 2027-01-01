import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { SUBJECT_MARKS } from '../../core/view/help'
import { PROJECTS_COPY } from '../../core/view/projects-page'

/** A banner as the look draws it. `over`, once what it says is over, draws in the room of its body, in place of it. */
export type NoticeBanner = BannerView & { over?: string }

type PageNotice = NoticeBanner & { id: string; sessionKeys: readonly SessionKey[] }

/**
 * How a session a notice names is now. `working`: the look reads it and its agent takes presses. `faulty`: one of the two
 * fails. `quiet`: neither can be told, since it ended, is gone, or has no inbox the look has read.
 */
export type NoticedSession = 'working' | 'quiet' | 'faulty'

const withDoneMark = (text: string) => `${SUBJECT_MARKS.done.mark} ${text}`

/** What a notice that is over says. It has no check mark while a session it names still has a fault. */
function overText(sessions: readonly NoticedSession[]): string {
  if (sessions.includes('faulty')) return PROJECTS_COPY.noticeOtherFault

  return withDoneMark(sessions.includes('quiet') ? PROJECTS_COPY.noticeOver : PROJECTS_COPY.noticeWorking)
}

/**
 * The notices a page that holds still shows, with the ones that are over since marked so, each at the height it has.
 * `stateOf` says which words are true.
 */
export function withEnded<T extends PageNotice>(
  shown: readonly T[],
  live: readonly T[],
  stateOf: (key: SessionKey) => NoticedSession,
): T[] {
  const ids = new Set(live.map(b => b.id))

  return shown.map(b => (ids.has(b.id) ? b : { ...b, over: overText(b.sessionKeys.map(stateOf)) }))
}
