import { nothingText } from './band'
import { NOTHING_NEEDED_TEXT } from './banners'
import { ghNoticeOf } from './pr-rows'
import type { PrRefreshView } from './pr-refresh'
import type { SessionView } from './session-view'
import { goalKeyPlan } from './status-keys'
import type { StatusKey } from './status-keys'
import { screenTabOf } from './tabs'

/** Each empty tab's title. The Status tab's is its own name. */
const EMPTY_TITLES = {
  needsYou: NOTHING_NEEDED_TEXT,
  findings: 'No findings yet',
  needsYouFirst: 'Nothing needed yet',
  needsYouHere: 'Nothing needed in this session',
  findingsHere: 'No findings in this session',
  needsYouAnywhere: 'Nothing needed in any session',
  findingsAnywhere: 'No findings in any session',
  prs: 'No PRs',
  prsFetching: 'Checking for PRs…',
} as const

export type EmptyText = { title: string; hint: string | null }

/**
 * What sits under an empty tab's text: Refresh PRs while a PR could not be read, or the goal's buttons and field.
 */
type EmptyUnder =
  { is: 'pr-refresh'; refresh: PrRefreshView } | { is: 'set-goal'; keys: StatusKey[]; isFieldOpen: boolean }

/**
 * `titleMark`: the place after an empty Asks or Findings tab's title for the running mark `nothingText` asks for while
 * an update checks the asks. The look keeps the place while no mark shows, so the title stays put. Null on other tabs.
 */
export type EmptyTab = EmptyText & { under: EmptyUnder | null; titleMark: { isRunning: boolean } | null }

/** The tabs that can point to another session's row while they are empty. */
export type NextTab = 'needsYou' | 'findings'

/** What the sessions a page does not list have for its empty tab. */
export type EmptyElsewhere = {
  /** Whether the look draws the next session's row under the text. */
  isNextDrawn: boolean
  /** Whether every session was read and none has a row for the tab. */
  isNothingAnywhere: boolean
  /** How many sessions work now, the page's own included. */
  working: number
  /** How many sessions are not read yet. */
  unread: number
  /** Whether no session has had a row for the tab before, so the text explains the tab. */
  isFirstTime: boolean
}

/** What a look knows about a tab that the shared view does not. */
type EmptyTabLook =
  | {
      tab: NextTab
      /** The agent's name in the hints, as in "Claude's questions". Null in a scoped look, which shows many agents. */
      agent: string | null
      /** More than 0 while the look draws a row or a settled row in place on the tab. */
      drawn: number
      /** Whether the look draws something in the tab's place that waits on the person, such as a stop or a failed read. */
      hasBlocker: boolean
      /** The host's own text in place of the Asks tab's, such as Codex's while it has not heard from its hooks. */
      hostText?: EmptyText | null
      /** Sessions the look shows that it has not read yet. */
      unreadSessions?: number
      /** For a look that leads an empty tab with the next session's row. Null while it has not looked at the others. */
      elsewhere?: EmptyElsewhere | null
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

const workingText = (working: number): string =>
  working === 0
    ? 'No sessions are working.'
    : working === 1
      ? '1 session is working.'
      : `${working} sessions are working.`

/** The text of an empty tab that also tells of the other sessions. `explains` is the sentence that says what the tab is for. */
function textWithElsewhere(tab: NextTab, elsewhere: EmptyElsewhere, explains: string): EmptyText {
  const { isNextDrawn, isNothingAnywhere, working, unread, isFirstTime } = elsewhere
  const isAsks = tab === 'needsYou'
  const here = isAsks ? EMPTY_TITLES.needsYouHere : EMPTY_TITLES.findingsHere
  if (isNextDrawn) return { title: here, hint: null }
  if (!isNothingAnywhere) return { title: here, hint: unread > 0 ? readingSessionsText(unread) : null }
  if (isFirstTime) return { title: isAsks ? EMPTY_TITLES.needsYouFirst : EMPTY_TITLES.findings, hint: explains }

  return { title: isAsks ? EMPTY_TITLES.needsYouAnywhere : EMPTY_TITLES.findingsAnywhere, hint: workingText(working) }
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

/** The subset of `SessionView` that `emptyTab` reads. */
export type EmptyTabView = {
  sync: Pick<SessionView['sync'], 'ledger'>
  statusPage: Pick<SessionView['statusPage'], 'isEmpty' | 'goal' | 'canRestoreGoal'>
  steps: Pick<SessionView['steps'], 'summary' | 'note' | 'needsYou' | 'notIn' | 'other'>
  prs: Pick<SessionView['prs'], 'gh' | 'refresh'>
}

/** Whether the Status page has nothing to say: no goal, no work, nothing that needs the person, no finished work they lack, and no stop. */
export const isStatusEmpty = ({ statusPage, steps }: Pick<EmptyTabView, 'statusPage' | 'steps'>): boolean =>
  statusPage.isEmpty &&
  steps.summary === null &&
  steps.note === null &&
  steps.needsYou === null &&
  steps.notIn === null &&
  steps.other === null

/**
 * The tab's empty state, or null while it has something to draw. Every look draws what this returns with its one empty
 * drawer, in place of the tab's list.
 */
export function emptyTab(view: EmptyTabView, look: EmptyTabLook): EmptyTab | null {
  if (look.tab === 'overview') {
    if (!isStatusEmpty(view)) return null

    return {
      ...EMPTY_STATUS_TEXT,
      under: {
        is: 'set-goal',
        keys: goalKeyPlan(view.statusPage),
        isFieldOpen: look.isGoalFieldOpen,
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
  const shown = look.elsewhere
    ? textWithElsewhere(look.tab, look.elsewhere, hint)
    : { title: EMPTY_TITLES[look.tab], hint }
  const { text, isChecking } = nothingText(view.sync.ledger, shown.title)

  return { title: text, hint: shown.hint, under: null, titleMark: { isRunning: isChecking } }
}
