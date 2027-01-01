import type { BannerView } from '../../core/view/banners'
import { PROJECTS_COPY } from '../../core/view/projects-page'

/** A banner as the look draws it. `over`, once what it says is over, draws in the room of its body, in place of it. */
export type NoticeBanner = BannerView & { over?: string }

/** The notices a page that holds still shows, with the ones that are over since marked so, each at the height it has. */
export function withEnded<T extends NoticeBanner & { id: string }>(shown: readonly T[], live: readonly T[]): T[] {
  const ids = new Set(live.map(b => b.id))

  return shown.map(b => (ids.has(b.id) ? b : { ...b, over: PROJECTS_COPY.noticeOver }))
}
