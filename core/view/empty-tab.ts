import { nothingText } from './band'
import { NOTHING_NEEDED_TEXT } from './banners'
import { ghNoticeOf } from './pr-rows'
import type { PrRefreshView } from './pr-refresh'
import type { SessionView } from './session-view'
import { goalKeyGroups } from './status-keys'
import type { StatusKey } from './status-keys'
import { screenTabOf } from './tabs'

/** Each empty tab's title. The Status tab's is its own name. */
const EMPTY_TITLES = {
  needsYou: NOTHING_NEEDED_TEXT,
  findings: 'No findings yet',
  prs: 'No PRs',
  prsFetching: 'Checking for PRs…',
} as const

/**
 * The muted line that leads the PRs tab while it draws no PR but its Closed list, which keeps the tab from reading
 * empty.
 */
export function noOpenPrsText(isFetchingPrs: boolean): string {
  return isFetchingPrs ? EMPTY_TITLES.prsFetching : 'No open PRs'
}

export type EmptyText = { title: string; hint: string | null }

/**
 * What sits under an empty tab's text: Refresh PRs while a PR could not be read, or the goal's buttons and field, with
 * the suggested goal's text while it shows.
 */
type EmptyUnder =
  | { is: 'pr-refresh'; refresh: PrRefreshView }
  | { is: 'set-goal'; keys: StatusKey[]; offerKeys: StatusKey[]; isFieldOpen: boolean; suggestion: string | null }

/**
 * `titleMark`: the place after an empty Asks or Findings tab's title for the running mark `nothingText` asks for while
 * an update checks the asks. The look keeps the place while no mark shows, so the title stays put. Null on other tabs.
 */
export type EmptyTab = EmptyText & { under: EmptyUnder | null; titleMark: { isRunning: boolean } | null }

/** What a look knows about a tab that the shared view does not. */
type EmptyTabLook =
  | {
      tab: 'needsYou' | 'findings'
      /** The agent's name in the hints, as in "Claude's questions". Null in a scoped look, which shows many agents. */
      agent: string | null
      /** More than 0 while the look draws a row, a settled row in place or a Closed line on the tab. */
      drawn: number
      /** Whether the look draws something in the tab's place that waits on the person, such as a stop or a failed read. */
      hasBlocker: boolean
      /** The host's own text in place of the Asks tab's, such as Codex's while it has not heard from its hooks. */
      hostText?: EmptyText | null
      /** Sessions the look shows that it has not read yet. */
      unreadSessions?: number
    }
  | {
      tab: 'prs'
      /** The host's word for a conversation with the agent, as in "when this session opens or links one". */
      place: string
      /** More than 0 while the look draws a PR block. */
      drawn: number
      isFetchingPrs: boolean
      unreadSessions?: number
    }
  | { tab: 'overview'; isGoalFieldOpen: boolean }

/** An empty tab's title while some of its sessions are not read yet, in place of one that says the tab is empty. */
export function readingSessionsText(unread: number): string {
  return `Reading ${unread} ${unread === 1 ? 'session' : 'sessions'}…`
}

/** The empty Status tab's text. Its title is the tab's name. */
export const EMPTY_STATUS_TEXT: { title: string; hint: string } = {
  title: screenTabOf('overview').label,
  hint: "What this session's work is for, where each part stands, and what changed. It fills in once the work starts.",
}

/** The hint under an empty PRs tab. */
export function prsEmptyHint(place: string): string {
  return `Your PRs show here when this ${place} opens or links one, or when your branch has one.`
}

/**
 * The tab's empty state, or null while it has something to draw. Every look draws what this returns with its one empty
 * drawer, in place of the tab's list.
 */
export function emptyTab(view: SessionView, look: EmptyTabLook): EmptyTab | null {
  if (look.tab === 'overview') {
    const page = view.statusPage
    if (!page.isEmpty) return null

    return {
      ...EMPTY_STATUS_TEXT,
      under: {
        is: 'set-goal',
        keys: goalKeyGroups(page).heading,
        offerKeys: goalKeyGroups(page).offer,
        isFieldOpen: look.isGoalFieldOpen,
        suggestion: page.suggestedGoal,
      },
      titleMark: null,
    }
  }
  if (look.tab === 'prs') {
    if (look.drawn > 0) return null
    const { refresh } = view.prs

    const unread = look.unreadSessions ?? 0
    return {
      title:
        unread > 0 ? readingSessionsText(unread) : look.isFetchingPrs ? EMPTY_TITLES.prsFetching : EMPTY_TITLES.prs,
      hint: ghNoticeOf(view.prs.gh)?.text ?? prsEmptyHint(look.place),
      under: refresh ? { is: 'pr-refresh', refresh } : null,
      titleMark: null,
    }
  }
  if (look.drawn > 0 || look.hasBlocker) return null
  if (look.tab === 'needsYou' && look.hostText) return { ...look.hostText, under: null, titleMark: null }
  const hint =
    look.tab === 'needsYou'
      ? `${look.agent === null ? "Agents'" : `${look.agent}'s`} questions and the tasks only you can do show up here.`
      : look.agent === null
        ? 'Agents flag issues and opportunities they spot beyond your task.'
        : `${look.agent} flags issues and opportunities it spots beyond your task.`
  const unread = look.unreadSessions ?? 0
  if (unread > 0) return { title: readingSessionsText(unread), hint, under: null, titleMark: { isRunning: true } }
  const { text, isChecking } = nothingText(view.sync.ledger, EMPTY_TITLES[look.tab])

  return { title: text, hint, under: null, titleMark: { isRunning: isChecking } }
}
