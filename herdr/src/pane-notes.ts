import { bannerOf } from '../../core/view/banners'
import type { BannerView } from '../../core/view/banners'
import type { Block } from './blocks'
import type { Followed } from './follow'
import { CODEX_ON_SHARED_DAEMON } from './screen'

/** The note at the top of All for a followed Codex the look cannot place, whose own page would say so. */
export const terminalNotes = (at: Followed): Block[] =>
  at.is === 'no-inbox' && at.isCodexOnSharedDaemon
    ? [
        {
          kind: 'note',
          id: 'codex-on-shared-server',
          text: CODEX_ON_SHARED_DAEMON,
          tone: 'muted',
          isHead: false,
          isAtEdge: true,
          isStrong: false,
          depth: 0,
        },
      ]
    : []

/** Says why keys do nothing once the open field went while the person typed in it. */
export const FIELD_LOST = 'Your reply field closed. Press esc to use the keys.'

/** The page's banners, under why the last press failed. */
export const bannersOf = (own: BannerView[], refusal: string | null): BannerView[] =>
  refusal === null ? own : [bannerOf('press-failed', refusal), ...own]
