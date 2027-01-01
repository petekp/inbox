import type { SessionKey } from '../../core/domain/session-tree'
import { emptyTab } from '../../core/view/empty-tab'
import { degradedNotices } from '../../core/view/degraded'
import { sessionGaps } from '../../core/view/scoped-nothing'
import type { ScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import type { Block } from './blocks'
import { emptyBlock } from './blocks'
import type { NoticeBanner } from './notice-banner'

/**
 * A notice on a page of several sessions. Its `id` holds while its text changes and other notices come and go.
 * `sessionKeys` are the sessions it names. `cause` is its block's, for a text with a passing time. `over` is its banner's.
 */
export type PageBanner = NoticeBanner & { id: string; sessionKeys: readonly SessionKey[]; cause?: string }

/** A page's notices as the first blocks of its list, so a tall stack of them scrolls with the rows and the bar stays. */
export const bannerBlocks = (banners: readonly PageBanner[]): Block[] =>
  banners.map(banner => ({
    kind: 'banner',
    id: `page-banner-${banner.id}`,
    banner,
    ...(banner.cause !== undefined && { cause: banner.cause }),
    buttons: [],
    feedback: null,
  }))

export function degradedBanners(view: ScopedView): PageBanner[] {
  return degradedNotices(view.degradedSources).map(notice => ({ kind: 'update-failed', tone: 'warning', ...notice }))
}

/** A banner whose kind the page shows once, which its kind identifies. */
export const onlyOfItsKind = (banner: Omit<PageBanner, 'id'>): PageBanner => ({ ...banner, id: banner.kind })

export function emptyAsksBlock(view: ScopedView, now: number): Block | null {
  const empty = emptyTab(sessionView(emptySession(), now, 5_000, NO_HOLDS), {
    tab: 'needsYou',
    agent: null,
    drawn: view.asks.length,
    hasBlocker: false,
    unreadSessions: view.unreadSessions,
    gaps: sessionGaps(view),
  })

  return empty ? emptyBlock('needsYou', empty) : null
}
