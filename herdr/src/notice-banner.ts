import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { PROJECTS_COPY } from '../../core/view/projects-page'

/** A banner as the look draws it. `over`, once what it says is over, draws in the room of its body, in place of it. */
export type NoticeBanner = BannerView & { over?: string }

type PageNotice = NoticeBanner & { id: string; sessionKeys: readonly SessionKey[] }

/**
 * The notices a page that holds still shows, with the ones that are over since marked so, each at the height it has. A
 * notice can also end because its session closed or has another fault, so `isWorking` says which words are true.
 */
export function withEnded<T extends PageNotice>(
  shown: readonly T[],
  live: readonly T[],
  isWorking: (key: SessionKey) => boolean,
): T[] {
  const ids = new Set(live.map(b => b.id))
  const overOf = (b: T) => (b.sessionKeys.every(isWorking) ? PROJECTS_COPY.noticeWorking : PROJECTS_COPY.noticeOver)

  return shown.map(b => (ids.has(b.id) ? b : { ...b, over: overOf(b) }))
}
