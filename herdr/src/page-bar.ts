import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import { HELP_COPY } from '../../core/view/help'
import { LEVEL_ALL } from './blocks'
import type { Followed } from './follow'
import { isShowable, type Page } from './nav-stack'
import { POINTS_TITLE } from './points-place'
import { sessionNameOf, type Sessions } from './scope'
import type { SessionPage } from './session-page'

/** A page above the one that shows, as the bar names it. */
export type Level = { page: Page; label: string }

/** The bar at the top of every page. */
export type Bar = {
  title: string
  /** The pages above it, All first. */
  above: Level[]
  /** On All, the session on the terminal the look follows, or null when it has none with an inbox. */
  here: { key: SessionKey; label: string } | null
}

/** What the bar names: the pages from All to the one on top, and what covers that one. */
type Shown = {
  path: readonly Page[]
  /** The session's page on top. */
  page: Pick<SessionPage, 'entry'>
  sessions: Sessions
  atTerminal: Followed
  isHelpShown: boolean
  isPointsShown: boolean
}

export function barOf({ path, page, sessions, atTerminal, isHelpShown, isPointsShown }: Shown): Bar {
  const nameOf = (p: Page): string => {
    if (p.is === 'all') return 'All sessions'
    const ownName = page.entry === null ? 'Inbox' : sessionDisplayName(page.entry.name)
    return p.is === 'session' ? (sessionNameOf(sessions.tree, p.key) ?? ownName) : ownName
  }
  const top: Page = path.at(-1) ?? { is: 'none' }
  const { followedKey } = sessions
  const isCovered = isHelpShown || isPointsShown
  const above = isCovered ? path : path.slice(0, -1)
  const isAtTerminal = atTerminal.is === 'session' && followedKey !== null && isShowable(followedKey, sessions)
  const isHereShown = top.is === 'all' && !isHelpShown && isAtTerminal

  return {
    title: isHelpShown ? HELP_COPY.name : isPointsShown ? POINTS_TITLE : nameOf(top),
    above: above.map(p => ({ page: p, label: p.is === 'all' ? LEVEL_ALL : nameOf(p) })),
    here: isHereShown ? { key: followedKey, label: nameOf({ is: 'session', key: followedKey }) } : null,
  }
}
