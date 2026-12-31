import { isUiWorthKeeping, keptUiStates } from '../../core/view/ui-controller'
import { SCROLLED_SESSIONS } from './list-places'
import type { HomeKey } from './session-homes'
import type { SessionPage } from './session-page'

/**
 * The pages the pane keeps at a draw: those in `recent`, which are the one it shows and the one it left last, the last
 * few it showed, which back returns to as they were, those holding a draft or a sent reply, and those with a press still
 * out, whose answer the page's press ids match. A press whose session is not listed keeps its page only until the press expires.
 */
export function keptPages(
  pages: ReadonlyMap<HomeKey, SessionPage>,
  recent: readonly SessionPage[],
  isListed: (page: SessionPage) => boolean,
): Map<HomeKey, SessionPage> {
  const worthKeeping = keptUiStates(Object.fromEntries(pages), null, Date.now())
  const lastShown = [...pages.values()]
    .filter(isListed)
    .sort((a, b) => b.shownAt - a.shownAt)
    .slice(0, SCROLLED_SESSIONS)
  const isWorthKeeping = (key: string, p: SessionPage) => key in worthKeeping && (isListed(p) || isUiWorthKeeping(p.ui))
  const awaitsPress = (p: SessionPage) => (isListed(p) ? p.queue.holdsPresses('session') : p.queue.holdsLivePress())

  return new Map(
    [...pages].filter(
      ([key, p]) => recent.includes(p) || lastShown.includes(p) || isWorthKeeping(key, p) || awaitsPress(p),
    ),
  )
}
